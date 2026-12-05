"use client";

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { createClient } from '@supabase/supabase-js';
import { authFetch } from '@/lib/authFetch';
import { pobierzListeKlientow } from '@/lib/klienciLista';
import { dostepObejmujeZajecia, dataZKluczaZajec } from '@/lib/dostepyDodatkowe';
import { wypiszZZajecPrzezBaze } from '@/lib/wypisZZajec';
import DostepyDodatkowe from '@/components/DostepyDodatkowe';
import OplacRateUmowy from '@/components/OplacRateUmowy';
import type { KarnetUmowy, KlientRaty } from '@/lib/rataUmowy';
import OdliczanieZawodow from '@/components/hyrox/OdliczanieZawodow';
import WyborRodzajuPortfela from '@/components/WyborRodzajuPortfela';
import { zmienPortfelAdmin, bonusPortfela, OPIS_BONUSU, type RodzajPortfela } from '@/lib/portfel';

// Bezpośrednia, bezpieczna inicjalizacja klienta Supabase
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Pomocnik do konwersji klucza VAPID
function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/\-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// POBIERANIE PEŁNE PAGINACJĄ (BEZ LIMITU 1000 REKORDÓW SUPABASE I BEZ UTRATY DANYCH)
const fetchAllFromSupabase = async (
  table: string,
  orderBy: string = 'id',
  ascending: boolean = true,
  maxPages: number = 100,
  selectColumns: string = '*',
  filterFn?: (query: any) => any
) => {
  let result: any[] = [];
  for (let i = 0; i < maxPages; i++) {
    let query = supabase
      .from(table)
      .select(selectColumns)
      .order(orderBy, { ascending })
      .range(i * 1000, (i + 1) * 1000 - 1);

    if (filterFn) {
      query = filterFn(query);
    }

    const { data, error } = await query;
    
    if (error) {
      if (orderBy !== 'id' && error.message?.includes('does not exist')) {
        return fetchAllFromSupabase(table, 'id', ascending, maxPages, selectColumns, filterFn);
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

// KALKULATOR PRZEDŁUŻENIA DO OSTATNIEGO DNIA MIESIĄCA KALENDARZOWEGO (DLA UMÓW 12M)
const getContractEndOfMonthDate = (baseDateStr?: string | null): string => {
  const today = new Date();
  let base = today;
  if (baseDateStr && baseDateStr !== '-') {
    const [y, m, d] = baseDateStr.split('-').map(Number);
    if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
      const parsed = new Date(y, m - 1, d);
      if (parsed > today) base = parsed;
    }
  }
  // Ostatni dzień kolejnego miesiąca kalendarzowego. Data liczona przez new Date, więc z grudnia
  // przechodzi na styczeń następnego roku (wcześniej powstawało np. „2026-13-31”).
  const koniec = new Date(base.getFullYear(), base.getMonth() + 2, 0);
  return `${koniec.getFullYear()}-${String(koniec.getMonth() + 1).padStart(2, '0')}-${String(koniec.getDate()).padStart(2, '0')}`;
};

// PRECYZYJNY PARSER DATY Z CLASS_KEY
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

// HELPER: POBIERANIE DATY ROZPOCZĘCIA WAŻNOŚCI KARNETU (waznyOd lub z opisu statusTekst)
const getPassStartDate = (k: any): string | null => {
  if (!k) return null;
  const directStart = k.waznyOd || k.wazny_od || k.validFrom || k.startDate;
  if (directStart && typeof directStart === 'string' && directStart.trim().length >= 10) {
    return directStart.trim().substring(0, 10);
  }
  if (k.statusTekst && typeof k.statusTekst === 'string') {
    const match = k.statusTekst.match(/wa[żz]ny\s+od:\s*(\d{4}-\d{2}-\d{2})/i);
    if (match && match[1]) {
      return match[1];
    }
  }
  return null;
};

// HELPER: CZY KARNET JEST W TEJ CHWILI AKTYWNIE ZAWIESZONY
const isPassCurrentlySuspended = (k: any, checkDateStr?: string) => {
  if (!k || !k.zawieszonyOd) return false;
  const d = checkDateStr || new Date().toISOString().split('T')[0];
  if (k.zawieszonyOd > d) return false;
  if (k.zawieszonyDo && k.zawieszonyDo < d) return false;
  return true;
};

// HELPER: OBLICZANIE LICZBY DNI DO WYDARZENIA DLA ZEGARA ODLICZAJĄCEGO
const getDaysUntilEvent = (targetDateStr: string, todayDateStr: string): number => {
  if (!targetDateStr || !todayDateStr) return 0;
  const [ty, tm, td] = targetDateStr.split('-').map(Number);
  const [ny, nm, nd] = todayDateStr.split('-').map(Number);
  const targetUtc = Date.UTC(ty, (tm || 1) - 1, td || 1);
  const todayUtc = Date.UTC(ny, (nm || 1) - 1, nd || 1);
  return Math.round((targetUtc - todayUtc) / (1000 * 60 * 60 * 24));
};

// POWIADOMIENIA DLA TRENERÓW (ŚCIŚLE 1X NA 5 MIN PRZED I 1X PO OSTATNIM TRENINGU, BEZ DUBLI)
const checkAndSendTrainerReminders = async (
  classes: any[],
  jednorazowe: any[],
  overridesMap: { [key: string]: any },
  trenerzyList: any[],
  allClientsList: any[],
  currentRole: string,
  currentUserEmail?: string
) => {
  try {
    if (currentRole === 'klubowicz') return;

    const now = new Date();
    const currentHour = now.getHours();
    const currentMinute = now.getMinutes();
    const currentTotalMinutes = currentHour * 60 + currentMinute;

    const pad = (n: number) => String(n).padStart(2, '0');
    const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const todayDisplay = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}`;
    const dayKeys = ['nd', 'pon', 'wt', 'sr', 'czw', 'pt', 'sob'];
    const dayKey = dayKeys[now.getDay()];

    if (dayKey === 'nd' || dayKey === 'sob') return;

    const todaysClasses: any[] = [];

    classes
      .filter((item: any) => item.days && item.days[dayKey])
      .forEach((item: any) => {
        const classKey = `${item.id}_${todayDisplay}`;
        const override = overridesMap[classKey];
        const cls = override ? { ...item, ...override, classKey } : { ...item, classKey };
        if (!cls.isOdwołane && !cls.isUsunięte && cls.start && cls.trainer) {
          todaysClasses.push(cls);
        }
      });

    jednorazowe
      .filter((item: any) => item.displayDate === todayDisplay || item.fullDateStr === todayIso)
      .forEach((item: any) => {
        const classKey = `${item.id}_${todayDisplay}`;
        const override = overridesMap[classKey];
        const cls = override ? { ...item, ...override, classKey } : { ...item, classKey };
        if (!cls.isOdwołane && !cls.isUsunięte && cls.start && cls.trainer) {
          todaysClasses.push(cls);
        }
      });

    if (todaysClasses.length === 0) return;

    const trainerClassesMap = new Map<string, any[]>();
    todaysClasses.forEach(cls => {
      const tName = (cls.trainer || '').trim();
      if (!tName) return;
      if (!trainerClassesMap.has(tName)) trainerClassesMap.set(tName, []);
      trainerClassesMap.get(tName)?.push(cls);
    });

    for (const [trainerName, trainerClassList] of trainerClassesMap.entries()) {
      const trainerObj = (trenerzyList || []).find((t: any) => 
        (t.imie_nazwisko || t.nazwa || '').trim().toLowerCase() === trainerName.toLowerCase() ||
        trainerName.toLowerCase().includes((t.imie_nazwisko || '').toLowerCase())
      );

      const trainerEmail = (trainerObj?.email || '').trim().toLowerCase();

      if (!trainerEmail || trainerEmail === 'maciejklaput@gmail.com') {
        continue;
      }

      if (currentRole === 'trener' && currentUserEmail && trainerEmail !== currentUserEmail.toLowerCase().trim()) {
        continue;
      }

      const trainerClientObj = (allClientsList || []).find((c: any) => 
        (c.email || c['E-mail'] || '').trim().toLowerCase() === trainerEmail
      );

      // A. POWIADOMIENIE DOKŁADNIE 5 MINUT PRZED KAŻDYM TRENINGIEM
      for (const cls of trainerClassList) {
        const [sh = '00', sm = '00'] = cls.start.split(':').map(Number);
        const classStartMinutes = sh * 60 + sm;
        const diffMinutes = classStartMinutes - currentTotalMinutes;

        if (diffMinutes <= 5 && diffMinutes >= 0) {
          const tag5min = `REMINDER_5MIN_${cls.classKey}_${todayIso}`;
          const storageKey = `fm_trainer_rem_5min_${cls.classKey}_${todayIso}`;

          if (typeof window !== 'undefined' && localStorage.getItem(storageKey)) {
            continue;
          }

          const { data: existingLog } = await supabase
            .from('booking_logs')
            .select('id')
            .eq('action_type', 'TRAINER_REMINDER_5MIN')
            .eq('rule_applied', tag5min)
            .limit(1);

          if (!existingLog || existingLog.length === 0) {
            await supabase.from('booking_logs').insert([{
              action_type: 'TRAINER_REMINDER_5MIN',
              status: 'SUCCESS',
              reason: `Wysłano przypomnienie 5 min przed zajęciami do trenera ${trainerEmail}`,
              rule_applied: tag5min,
              payload: { class_key: cls.classKey, trainer_email: trainerEmail }
            }]);

            const messageContent = `Cześć ${trainerObj.imie_nazwisko || trainerName}! Za 5 minut rozpoczyna się Twój trening: ${cls.title} (${cls.start} - ${cls.end || ''}). Pamiętaj o sprawdzeniu listy obecności uczestników w aplikacji! [${tag5min}]`;

            await supabase.from('czat_wiadomosci').insert([{
              nadawca: 'Aplikacja FORMA MARZEŃ',
              nadawca_email: 'system@formamarzen.pl',
              nadawca_rola: 'system',
              odbiorca: trainerObj.imie_nazwisko || trainerName,
              odbiorca_email: trainerEmail,
              odbiorca_rola: 'trener',
              tresc: messageContent,
              created_at: new Date().toISOString()
            }]);

            if (typeof window !== 'undefined') {
              localStorage.setItem(storageKey, 'true');
            }

            if (trainerClientObj?.id) {
              try {
                await authFetch('/api/push/send', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    clientIds: [trainerClientObj.id],
                    payload: {
                      title: `Sprawdź obecność: ${cls.title}`,
                      body: `Twój trening rozpoczyna się za 5 minut (${cls.start}). Pamiętaj o sprawdzeniu obecności!`,
                      url: '/',
                      typ: 'TRAINER_ATTENDANCE_REMINDER'
                    }
                  })
                });
              } catch (e) {}
            }
          }
        }
      }

      // B. POWIADOMIENIE PO ZAKOŃCZENIU OSTATNIEGO TRENINGU DNIA
      let latestEndMinutes = 0;
      trainerClassList.forEach(cls => {
        const [eh = '00', em = '00'] = (cls.end || cls.start).split(':').map(Number);
        const endMin = eh * 60 + em;
        if (endMin > latestEndMinutes) {
          latestEndMinutes = endMin;
        }
      });

      const minutesAfterLastClass = currentTotalMinutes - latestEndMinutes;
      if (minutesAfterLastClass >= 0 && minutesAfterLastClass <= 120) {
        const tagEndOfDay = `REMINDER_END_OF_DAY_${trainerEmail}_${todayIso}`;
        const storageKeyEnd = `fm_trainer_rem_end_${trainerEmail}_${todayIso}`;

        if (typeof window !== 'undefined' && localStorage.getItem(storageKeyEnd)) {
          continue;
        }

        const { data: existingEndLog } = await supabase
          .from('booking_logs')
          .select('id')
          .eq('action_type', 'TRAINER_REMINDER_END_OF_DAY')
          .eq('rule_applied', tagEndOfDay)
          .limit(1);

        if (!existingEndLog || existingEndLog.length === 0) {
          await supabase.from('booking_logs').insert([{
            action_type: 'TRAINER_REMINDER_END_OF_DAY',
            status: 'SUCCESS',
            reason: `Wysłano podsumowanie dnia do trenera ${trainerEmail}`,
            rule_applied: tagEndOfDay,
            payload: { trainer_email: trainerEmail, classes_count: trainerClassList.length }
          }]);

          const messageContent = `Cześć ${trainerObj.imie_nazwisko || trainerName}! Zakończyłeś już wszystkie swoje dzisiejsze treningi (${trainerClassList.length} ${trainerClassList.length === 1 ? 'trening' : 'treningi'}). Czy sprawdziłeś i oznaczyłeś wszystkie obecności na dzisiejszych zajęciach? Prosimy o weryfikację list w grafiku. Dziękujemy za wykonaną pracę! [${tagEndOfDay}]`;

          await supabase.from('czat_wiadomosci').insert([{
            nadawca: 'Aplikacja FORMA MARZEŃ',
            nadawca_email: 'system@formamarzen.pl',
            nadawca_rola: 'system',
            odbiorca: trainerObj.imie_nazwisko || trainerName,
            odbiorca_email: trainerEmail,
            odbiorca_rola: 'trener',
            tresc: messageContent,
            created_at: new Date().toISOString()
          }]);

          if (typeof window !== 'undefined') {
            localStorage.setItem(storageKeyEnd, 'true');
          }

          if (trainerClientObj?.id) {
            try {
              await authFetch('/api/push/send', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  clientIds: [trainerClientObj.id],
                  payload: {
                    title: 'Weryfikacja obecności z dzisiejszego dnia',
                    body: `Zakończyłeś dzisiejsze treningi. Upewnij się, że uzupełniłeś obecności na wszystkich swoich zajęciach!`,
                    url: '/',
                    typ: 'TRAINER_DAY_COMPLETION'
                  }
                })
              });
            } catch (e) {}
          }
        }
      }
    }
  } catch (err) {
    console.error('Błąd w module przypomnień dla trenerów:', err);
  }
};

export default function DashboardPage() {
  const nowLocal = new Date();
  const todayStr = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
  const todayDateOnly = todayStr;
  const currentTimeStr = `${String(nowLocal.getHours()).padStart(2, '0')}:${String(nowLocal.getMinutes()).padStart(2, '0')}`;
  
  // SYSTEM POWIADOMIEŃ TOAST
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'error' | 'warning' | 'info' } | null>(null);

  const showToast = (text: string, type: 'success' | 'error' | 'warning' | 'info' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage(null), 4000);
  };

  // ZABEZPIECZENIE PRZED WIELOKROTNYM SZYBKIM KLIKNIĘCIEM
  const [isSubmittingBooking, setIsSubmittingBooking] = useState(false);
  const isSubmittingRef = useRef(false);

  // STANY DLA ZEGARA ODLICZAJĄCEGO DO WYDARZEŃ
  const [countdownEvents, setCountdownEvents] = useState<any[]>([]);
  const [isCountdownModalOpen, setIsCountdownModalOpen] = useState(false);
  const [countdownTitleInput, setCountdownTitleInput] = useState('');
  const [countdownDateInput, setCountdownDateInput] = useState(todayStr);
  const [isSavingCountdown, setIsSavingCountdown] = useState(false);
  const isSavingCountdownRef = useRef(false);
  // Tryb automatów grafiku (ustawiany w bazie): 'wykonanie' – automaty wykonuje serwer i baza, nie ta przeglądarka
  const trybAutomatowRef = useRef<'obserwacja' | 'wykonanie'>('obserwacja');
  const [confirmDeleteCountdownId, setConfirmDeleteCountdownId] = useState<number | null>(null);
  const [showAllCountdowns, setShowAllCountdowns] = useState(false);

  // POMOCNIK GENEROWANIA WARIANTÓW CLASS_KEY (ODPORNY NA PREFIKSY NP. j_15 ORAZ BIEŻĄCY ROK)
  const getKeysVariants = (classId: string | number, dateStr: string, explicitYear?: number) => {
    const keys = new Set<string>();
    if (!dateStr) return [`${classId}`];
    
    keys.add(`${classId}_${dateStr}`);

    if (dateStr.includes('/')) {
      const parts = dateStr.split('/');
      const d = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10);
      const yr = explicitYear || (selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear());

      const dPadded = String(d).padStart(2, '0');
      const mPadded = String(m).padStart(2, '0');

      keys.add(`${classId}_${dPadded}/${mPadded}`);
      keys.add(`${classId}_${d}/${m}`);
      keys.add(`${classId}_${yr}-${mPadded}-${dPadded}`);
    } else if (dateStr.includes('-')) {
      const parts = dateStr.split('-');
      if (parts.length === 3) {
        const yr = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10);
        const d = parseInt(parts[2], 10);
        const dPadded = String(d).padStart(2, '0');
        const mPadded = String(m).padStart(2, '0');

        keys.add(`${classId}_${dPadded}/${mPadded}`);
        keys.add(`${classId}_${d}/${m}`);
        keys.add(`${classId}_${yr}-${mPadded}-${dPadded}`);
      }
    }
    return Array.from(keys);
  };

  // UNIWERSALNA FUNKCJA WYSYŁANIA POWIADOMIEŃ PUSH
  const sendPushNotification = async (
    clientIds: number | string | (number | string)[],
    payload: { title?: string; body?: string; url?: string; typ?: string; type?: string }
  ) => {
    try {
      const rawIds = Array.isArray(clientIds) ? clientIds : [clientIds];
      const validIds = rawIds
        .map(id => Number(id))
        .filter(id => !isNaN(id) && id > 0 && id !== 5000 && id !== 999999999);

      if (validIds.length === 0) return;

      const res = await authFetch('/api/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientIds: validIds,
          payload: {
            title: payload.title || 'FORMA MARZEŃ',
            body: payload.body || '',
            url: payload.url || '/',
            typ: payload.typ || payload.type || 'PUSH'
          }
        })
      });

      await res.json();
    } catch (err) {
      console.error('[PUSH CLIENT ERROR] Błąd wywołania sendPushNotification:', err);
    }
  };

  // POMOCNIK: POBIERANIE PEŁNEGO IMIENIA I NAZWISKA KLUBOWICZA
  const resolveClientFullName = async (clientId: number | string, fallbackObj?: any): Promise<string> => {
    const idNum = Number(clientId);
    const fromState = (klienciList || []).find((c: any) => Number(c.id) === idNum);
    if (fromState) {
      const full = `${fromState.firstName || fromState.Imię || ''} ${fromState.lastName || fromState.Nazwisko || ''}`.trim();
      if (full) return full;
    }
    if (fallbackObj) {
      const full = `${fallbackObj.firstName || fallbackObj.Imię || ''} ${fallbackObj.lastName || fallbackObj.Nazwisko || ''}`.trim();
      if (full) return full;
    }
    const { data: dbClient } = await supabase
      .from('klienci')
      .select('id, "Imię", "Nazwisko"')
      .eq('id', idNum)
      .maybeSingle();
    if (dbClient) {
      const full = `${(dbClient as any)['Imię'] || ''} ${(dbClient as any)['Nazwisko'] || ''}`.trim();
      if (full) return full;
    }
    return `Klubowicz #${idNum}`;
  };

  // AUTOMATY PO WYPISANIU SIĘ KOGOŚ – wykonywane przez bazę (funkcja automat_po_wypisie: sama sprawdza warunki,
  // odwołuje zajęcia przy zbyt małej liczbie osób albo przenosi z listy rezerwowej) – tylko w trybie 'wykonanie'.
  // Zwraca null, gdy funkcji nie ma albo wystąpił błąd (baza wtedy niczego nie zmieniła) – strona robi to po staremu.
  const automatyPoWypisie = async (classItem: any, displayDate: string, odwolanie: boolean): Promise<{ odwolano: boolean } | null> => {
    if (trybAutomatowRef.current !== 'wykonanie' || !classItem || !displayDate) return null;
    let d = 0, m = 0, y = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    if (displayDate.includes('/')) {
      [d, m] = displayDate.split('/').map(Number);
    } else if (displayDate.includes('-')) {
      const p = displayDate.split('-').map(Number);
      y = p[0]; m = p[1]; d = p[2];
    }
    if (!d || !m || !y) return null;
    const dataIso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const { data, error } = await supabase.rpc('automat_po_wypisie', { p_id: String(classItem.id), p_data: dataIso, p_odwolanie: odwolanie });
    if (error || !data || !(data as any).ok) return null;
    for (const p of ((data as any).push || []) as any[]) {
      await sendPushNotification(p.ids || [], { title: p.title, body: p.body, url: '/' });
    }
    return { odwolano: !!(data as any).odwolano };
  };

  // ZAPIS NA ZAJĘCIA – WEJŚCIE Z KARNETU ZABIERA BAZA (funkcja karnet_zuzyj_wejscie: sprawdza zapis i uprawnienia,
  // zmienia tylko wskazany karnet, wejść o 1 mniej). Strona wybiera karnet jak dotąd (passIndex).
  // Gdy funkcji jeszcze nie ma w bazie (chwila między wdrożeniem strony a migracją) – zapis po staremu.
  const zuzyjWejscieZKarnetu = async (klientId: number | string, updatedKarnety: Array<{ id?: unknown; nazwa?: string }>, passIndex: number, classKey: string) => {
    const k = updatedKarnety[passIndex] || {};
    const { data, error } = await supabase.rpc('karnet_zuzyj_wejscie', {
      p_klient_id: Number(klientId),
      p_class_key: classKey,
      p_indeks: passIndex,
      p_karnet_id: k.id !== null && k.id !== undefined ? String(k.id) : null,
      p_nazwa: k.nazwa ?? null,
    });
    if (error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''))) {
      await supabase.from('klienci').update({ karnetyKlubowicza: updatedKarnety }).eq('id', klientId);
      return;
    }
    const wynik = data as { ok?: boolean; powod?: string } | null;
    if (error || !wynik?.ok) console.warn('karnet_zuzyj_wejscie:', error?.message || wynik?.powod);
  };

  // AUTOMATYCZNY AWANS Z LISTY REZERWOWEJ I WYSYŁKA PUSH
  const promoteWaitlistMember = async (classItem: any, displayDate: string, currentSignups: any[], removedUserId: number) => {
    if (!classItem) return;
    if (await automatyPoWypisie(classItem, displayDate, false)) return;
    const classKey = `${classItem.id}_${displayDate}`;
    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const allVariantKeys = getKeysVariants(classItem.id, displayDate, classYear);
    const limitZajec = classItem.limit || 12;
    
    const pozostali = currentSignups.filter((u: any) => String(u.klient_id || u.id) !== String(removedUserId));
    const listaGlowna = pozostali.filter((u: any) => u.status === 'zapisany');
    const rezerwa = pozostali.filter((u: any) => u.status === 'krzesełko');

    if (listaGlowna.length < limitZajec && rezerwa.length > 0) {
      let d = 1, m = 1;
      if (displayDate.includes('/')) {
        [d, m] = displayDate.split('/').map(Number);
      } else if (displayDate.includes('-')) {
        const p = displayDate.split('-').map(Number);
        m = p[1]; d = p[2];
      }
      const [sh = '00', sm = '00'] = (classItem.start || '00:00').split(':');
      const classStartDateTime = new Date(classYear, m - 1, d, parseInt(sh), parseInt(sm), 0);
      const diffMinutes = (classStartDateTime.getTime() - new Date().getTime()) / (1000 * 60);

      const posortowanaRezerwa = rezerwa.sort((a: any, b: any) => {
        if (a.created_at && b.created_at) return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        return Number(a.zapis_id || a.id) - Number(b.zapis_id || b.id);
      });

      let promotedUser = null;
      for (const wMember of posortowanaRezerwa) {
        const cutoffMin = wMember.waitlist_cutoff_minutes !== undefined && wMember.waitlist_cutoff_minutes !== null 
          ? Number(wMember.waitlist_cutoff_minutes) 
          : 30;
        if (diffMinutes > cutoffMin) {
          promotedUser = wMember;
          break;
        }
      }

      if (promotedUser) {
        const pClientId = Number(promotedUser.klient_id || promotedUser.id);
        const pZapisId = promotedUser.zapis_id;
        const promotedFullName = await resolveClientFullName(pClientId, promotedUser);

        if (pZapisId) {
          await supabase.from('zapisy_zajec').update({ status: 'zapisany' }).eq('id', pZapisId);
        }
        if (promotedUser.class_key) {
          await supabase.from('zapisy_zajec').update({ status: 'zapisany' }).eq('class_key', promotedUser.class_key).eq('klient_id', pClientId);
        }
        await supabase.from('zapisy_zajec').update({ status: 'zapisany' }).in('class_key', allVariantKeys).eq('klient_id', pClientId);
        
        setZapisyNaZajecia(prev => {
          const updated = { ...prev };
          allVariantKeys.forEach(vk => {
            if (updated[vk]) {
              updated[vk] = updated[vk].map(u => 
                String(u.klient_id || u.id) === String(pClientId)
                  ? { ...u, status: 'zapisany' }
                  : u
              );
            }
          });
          return updated;
        });

        await sendPushNotification(pClientId, {
          title: `Jesteś na liście głównej: ${classItem.title}!`,
          body: `Zwolniło się miejsce! Zostałeś przeniesiony z listy rezerwowej na listę główną treningu ${classItem.title} (${displayDate} ${classItem.start}).`,
          url: '/'
        });

        const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
        const dayOfWeekName = dayNames[classStartDateTime.getDay()];
        const formattedFullDate = `${dayOfWeekName}, ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${classYear}`;
        const durationText = calculateDuration(classItem.start, classItem.end);

        await supabase.from('transakcje').insert([{ 
          klient_id: pClientId, 
          typ_operacji: 'awans_z_krzesełka', 
          class_key: classKey, 
          opis: `${promotedFullName} - Automatyczny awans z listy rezerwowej na listę główną: ${classItem.title} (${formattedFullDate} ${classItem.start}-${classItem.end || ''}, ${durationText}). Status: ✅ Lista główna.` 
        }]);
        
        await supabase.from('booking_logs').insert([{
          action_type: 'WAITLIST_PROMOTION',
          status: 'SUCCESS',
          reason: `${promotedFullName} (ID:${pClientId}) awansowany na listę główną w ${classKey}`,
          rule_applied: 'waitlist_auto_promotion',
          payload: { klient_id: pClientId, klient_nazwa: promotedFullName, class_key: classKey, zapis_id: pZapisId }
        }]);
      }
    }
  };
  
  // REJESTRACJA I ZAPIS SUBSKRYPCJI PUSH
  const subscribeToPushNotifications = async (klientId: number) => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return;

      await navigator.serviceWorker.register('/sw.js');
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();

      if (!subscription) {
        const publicVapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
        if (!publicVapidKey) return;

        const convertedVapidKey = urlBase64ToUint8Array(publicVapidKey);
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: convertedVapidKey
        });
      }

      if (subscription) {
        const subStr = JSON.stringify(subscription);
        await supabase.from('klienci').update({ push_subscription: subStr }).eq('id', klientId);
      }
    } catch (err) {
      console.warn('Nie udało się zarejestrować powiadomień Push:', err);
    }
  };

  // NORMALIZACJA I DOPASOWYWANIE NAZW ZAJĘĆ
  const normalizeText = (text: string): string => {
    if (!text) return '';
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[\/\-\_\,\.\+\&\(\)]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const areClassNamesMatching = (nameA: string, nameB: string): boolean => {
    if (!nameA || !nameB) return false;
    const normA = normalizeText(nameA);
    const normB = normalizeText(nameB);

    if (normA === normB) return true;
    if (normA.replace(/\s+/g, '') === normB.replace(/\s+/g, '')) return true;
    if (normA.length >= 5 && normB.length >= 5 && (normA.includes(normB) || normB.includes(normA))) return true;

    return false;
  };

  // WERYFIKACJA UPRAWNIEŃ KARNETU DO ZAJĘĆ — ŚCIŚLE WEDŁUG USTAWIEŃ PRZY DANYM KARNCIE (BEZ WYJĄTKÓW PO NAZWIE)
  const checkPassAllowsClass = (passItem: any, classTitle: string, allPassDefs: any[]) => {
    if (!passItem || !classTitle) return false;
    const passName = (passItem.nazwa || passItem.pass || '').trim();
    const normPassName = normalizeText(passName);
    const normClassTitle = normalizeText(classTitle);

    // 1. Zawsze szukamy aktualnej definicji karnetu w bazie (nadrzędna nad kopią w profilu klienta)
    const def = (allPassDefs || []).find((d: any) => {
      const defName = (d.nazwa || '').trim();
      return defName.toLowerCase() === passName.toLowerCase() || normalizeText(defName) === normPassName;
    });

    if (def) {
      const accessType = normalizeText(def.dostep_do_zajec || def.dostepDo || '');
      if (accessType.includes('wszystk') || accessType === 'all') {
        return true;
      }

      let meta: any = {};
      try {
        meta = typeof def.inne_ustawienia === 'string' ? JSON.parse(def.inne_ustawienia) : (def.inne_ustawienia || {});
      } catch (e) {
        meta = {};
      }

      const defAllowedList =
        (Array.isArray(def.dostep_zajecia) && def.dostep_zajecia.length > 0 ? def.dostep_zajecia : null) ||
        meta.zaznaczoneZajecia ||
        meta.zaznaczone_zajecia ||
        meta.wybraneZajecia ||
        meta.wybrane_zajecia ||
        def.zaznaczoneZajecia ||
        [];

      if (Array.isArray(defAllowedList) && defAllowedList.length > 0) {
        return defAllowedList.some((item: any) => {
          const itemName = typeof item === 'string' ? item : (item.nazwa || item.title || item.name || '');
          const normItem = normalizeText(itemName);
          return normItem === normClassTitle || normItem.replace(/\s+/g, '') === normClassTitle.replace(/\s+/g, '');
        });
      }

      // Wybrano "określonych zajęć", ale żadne zajęcia nie są zaznaczone -> brak dostępu
      return false;
    }

    // 2. Fallback wyłącznie gdy definicji karnetu nie ma już w cenniku
    const passAccessType = normalizeText(passItem.dostepDo || passItem.dostep_do_zajec || '');
    if (passAccessType.includes('wszystk') || passAccessType === 'all') {
      return true;
    }

    const allowedList = passItem.zaznaczoneZajecia || passItem.wybraneZajecia || [];
    if (Array.isArray(allowedList) && allowedList.length > 0) {
      return allowedList.some((item: any) => {
        const itemName = typeof item === 'string' ? item : (item.nazwa || item.title || item.name || '');
        const normItem = normalizeText(itemName);
        return normItem === normClassTitle || normItem.replace(/\s+/g, '') === normClassTitle.replace(/\s+/g, '');
      });
    }

    return false;
  };

  // STANY DANYCH I WIDOKU
  const [adminViewTab, setAdminViewTab] = useState<'grafik' | 'operacje'>('grafik');
  const [clientSearch, setClientSearch] = useState('');
  const [operationsSearchQuery, setOperationsSearchQuery] = useState('');
  const [operationsDateRange, setOperationsDateRange] = useState({
    from: `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-01`,
    to: todayStr
  });

  const [klienciList, setKlienciList] = useState<any[]>([]);
  const [zespolTrenerzy, setZespolTrenerzy] = useState<any[]>([]);
  const [zapisaneZajecia, setZapisaneZajecia] = useState<any[]>([]);
  const [jednorazoweZajecia, setJednorazoweZajecia] = useState<any[]>([]);
  const [nadpisaneZajeciaDni, setNadpisaneZajeciaDni] = useState<{ [key: string]: any }>({});
  const [wydarzeniaKilkudniowe, setWydarzeniaKilkudniowe] = useState<any[]>([]);
  const [zapisyNaZajecia, setZapisyNaZajecia] = useState<{ [key: string]: any[] }>({});
  const [rodzajeZajec, setRodzajeZajec] = useState<any[]>([]);
  const [wszystkieTransakcje, setWszystkieTransakcje] = useState<any[]>([]);
  const [indywidualneLimity, setIndywidualneLimity] = useState<any[]>([]);
  const [appRole, setAppRole] = useState<'admin' | 'trener' | 'klubowicz'>('klubowicz');
  const [dostepneKarnety, setDostepneKarnety] = useState<any[]>([]);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [currentTrenerProfile, setCurrentTrenerProfile] = useState<any>(null);
  const [ogloszeniaList, setOgloszeniaList] = useState<any[]>([]);
  
  const [tableActionClient, setTableActionClient] = useState<any | null>(null);
  const [profileClient, setProfileClient] = useState<any | null>(null);
  
  const [isExtendPassModalOpen, setIsExtendPassModalOpen] = useState(false);
  // umowa 12M: zamiast „Przedłuż” – „Opłać ratę” (wpłata gotówką / przelewem, cena z karnetu klubowicza)
  const [rataDoOplaty, setRataDoOplaty] = useState<{ klientId: number; imieNazwisko: string; karnet: KarnetUmowy } | null>(null);
  const otworzOplateRaty = (klient: KlientRaty, karnet: KarnetUmowy) =>
    setRataDoOplaty({ klientId: klient.id, imieNazwisko: `${klient.firstName || ''} ${klient.lastName || ''}`.trim(), karnet });
  const jestUmowa = (karnet?: KarnetUmowy | null) => !!karnet && (isContractPass(karnet) || isContractPass(dostepneKarnety.find(k => k.nazwa === karnet.nazwa)));
  const [extendPassTarget, setExtendPassTarget] = useState<any | null>(null);
  const [extendSelectedNewPassName, setExtendSelectedNewPassName] = useState('');
  const [extendNewDate, setExtendNewDate] = useState('');
  const [isEditingNewPassType, setIsEditingNewPassType] = useState(false);
  const [isEditingNewDate, setIsEditingNewDate] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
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
  const [isBuyPassModalOpen, setIsBuyPassModalOpen] = useState(false);
  const [selectedBuyPass, setSelectedBuyPass] = useState('');
  const [activationMode, setActivationMode] = useState<'today' | 'after'>('today');
  const [selectedClass, setSelectedClass] = useState<any | null>(null);
  const [isSearchingClient, setIsSearchingClient] = useState(false);
  const [searchClientQuery, setSearchClientQuery] = useState('');
  const [clientToUnregister, setClientToUnregister] = useState<any | null>(null);
  const [clientToMarkAbsent, setClientToMarkAbsent] = useState<any | null>(null);
  const [blokadaZapisow, setBlokadaZapisow] = useState(false);
  const [dlugoscBlokady, setDlugoscBlokady] = useState('3');
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});

  const [isWaitlistModalOpen, setIsWaitlistModalOpen] = useState(false);
  const [selectedWaitlistCutoff, setSelectedWaitlistCutoff] = useState<number>(30);
  const [isEditWaitlistModalOpen, setIsEditWaitlistModalOpen] = useState(false);
  const [editWaitlistTarget, setEditWaitlistTarget] = useState<any | null>(null);
  const [editWaitlistCutoff, setEditWaitlistCutoff] = useState<number>(30);

  // STANY ZINTEGROWANE Z GRAFIKU
  const [activeMenuClassId, setActiveMenuClassId] = useState<string | null>(null);
  const [historyModalClass, setHistoryModalClass] = useState<any | null>(null);
  const [modalHistoryData, setModalHistoryData] = useState<any[]>([]);

  const [editClassModalData, setEditClassModalData] = useState<any | null>(null);
  const [editStartHour, setEditStartHour] = useState('08');
  const [editStartMin, setEditStartMin] = useState('00');
  const [editEndHour, setEditEndHour] = useState('09');
  const [editEndMin, setEditEndMin] = useState('00');
  const [editTrainer, setEditTrainer] = useState('');
  const [editLimit, setEditLimit] = useState('12');

  const [duplicateModalData, setDuplicateModalData] = useState<any | null>(null);
  const [dupDate, setDupDate] = useState('2026-08-07');
  const [dupStartHour, setDupStartHour] = useState('14');
  const [dupStartMin, setDupStartMin] = useState('15');
  const [dupEndHour, setDupEndHour] = useState('15');
  const [dupEndMin, setDupEndMin] = useState('15');
  const [dupPlan, setDupPlan] = useState('');
  const [dupTrainer, setDupTrainer] = useState('');
  const [dupLimit, setDupLimit] = useState('12');

  // MODAL WYDARZEŃ
  const [isMultiDayModalOpen, setIsMultiDayModalOpen] = useState(false);
  const [eventModeType, setEventModeType] = useState<'jednodniowe' | 'kilkudniowe'>('kilkudniowe');
  const [multiDayTitle, setMultiDayTitle] = useState('OBÓZ W WAŁCZU');
  const [multiDayFrom, setMultiDayFrom] = useState(todayStr);
  const [multiDayTo, setMultiDayTo] = useState(todayStr);

  const [calendarViewDate, setCalendarViewDate] = useState<Date | null>(new Date());
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);

  const [showAllMyClasses, setShowAllMyClasses] = useState(false);
  const [selectedWeekDate, setSelectedWeekDate] = useState<Date>(new Date());
  // Obecności: zajęcia z ostatnich 14 dni z niesprawdzoną obecnością (admin – wszystkie, trener – swoje; liczy baza)
  const [niesprawdzoneObecnosci, setNiesprawdzoneObecnosci] = useState<any[]>([]);

  const [bookingRules, setBookingRules] = useState<any>({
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
  });

  // PRECYZYJNY HELPER ROZWIĄZYWANIA ZAJĘĆ (ODPORNY NA PREFIKS j_ I INNE WARIANTY)
  const findClassDetails = (classId: string | number, dateStr: string) => {
    if (!dateStr) return null;
    let d = 1, m = 1;
    const now = new Date();
    let year = now.getFullYear();

    if (dateStr.includes('-')) {
      const parts = dateStr.split('-').map(Number);
      if (parts.length === 3) {
        year = parts[0];
        m = parts[1];
        d = parts[2];
      }
    } else if (dateStr.includes('/')) {
      const parts = dateStr.split('/').map(Number);
      d = parts[0];
      m = parts[1];
      const currentMonth = now.getMonth() + 1;
      const currentDay = now.getDate();
      
      if (m < currentMonth || (m === currentMonth && d < currentDay)) {
        year = now.getFullYear() + 1;
      } else {
        year = now.getFullYear();
      }
    }

    const dayDate = new Date(year, m - 1, d);
    const dayOfWeek = dayDate.getDay();
    const dayKeys = ['nd', 'pon', 'wt', 'sr', 'czw', 'pt', 'sob'];
    const dayKey = dayKeys[dayOfWeek] || 'pon';
    const displayDateStr = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
    const isoDateStr = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

    const jednorazClass = jednorazoweZajecia.find(j => 
      String(j.id) === String(classId) && 
      (j.fullDateStr === isoDateStr || j.displayDate === displayDateStr || j.displayDate === dateStr)
    );

    const stdClass = zapisaneZajecia.find(z => 
      String(z.id) === String(classId) && z.days && z.days[dayKey] === true
    );

    const baseClass = jednorazClass || stdClass;
    if (!baseClass) return null;

    const classKey = `${classId}_${dateStr}`;
    const override = nadpisaneZajeciaDni[classKey] || 
      nadpisaneZajeciaDni[`${classId}_${isoDateStr}`] || 
      nadpisaneZajeciaDni[`${classId}_${displayDateStr}`];

    if (override) {
      if (override.isUsunięte) return null;
      return {
        ...baseClass,
        ...override,
        targetDayDate: dayDate,
        displayDateStr,
        isoDateStr,
        dayKey
      };
    }

    return {
      ...baseClass,
      targetDayDate: dayDate,
      displayDateStr,
      isoDateStr,
      dayKey
    };
  };

  // PRECYZYJNA KALKULACJA ODLICZANIA DO KOŃCA MOŻLIWOŚCI WYPISANIA
  const getCancelDeadlineInfo = (classItem: any, displayDate: string) => {
    if (!classItem || classItem.isOdwołane || classItem.isUsunięte) return null;
    const trainingName = classItem.title || '';
    const cancelDeadlineMinutes = bookingRules.cancel_deadline_per_class?.[trainingName] !== undefined
      ? Number(bookingRules.cancel_deadline_per_class[trainingName])
      : Number(bookingRules.cancel_deadline_minutes ?? 90);

    if (!displayDate || !classItem.start) return null;

    let d = 1, m = 1;
    if (displayDate.includes('/')) {
      [d, m] = displayDate.split('/').map(Number);
    } else if (displayDate.includes('-')) {
      const p = displayDate.split('-').map(Number);
      m = p[1];
      d = p[2];
    }

    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const [sh = '00', sm = '00'] = (classItem.start || '00:00').split(':');
    const classStartDateTime = new Date(classYear, m - 1, d, parseInt(sh), parseInt(sm), 0);
    const now = new Date();
    const diffMinutes = (classStartDateTime.getTime() - now.getTime()) / (1000 * 60);

    if (diffMinutes <= 0) {
      return {
        canCancel: false,
        status: 'past',
        label: 'Zajęcia zakończone',
        minutesLeftToCancel: 0
      };
    }

    if (diffMinutes <= cancelDeadlineMinutes) {
      return {
        canCancel: false,
        status: 'locked',
        label: 'Minął czas na bezpłatny wypis',
        minutesLeftToCancel: 0
      };
    }

    const minutesLeft = Math.floor(diffMinutes - cancelDeadlineMinutes);

    if (minutesLeft <= 120) {
      const hours = Math.floor(minutesLeft / 60);
      const mins = minutesLeft % 60;
      const timeStr = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
      return {
        canCancel: true,
        status: 'countdown',
        label: `⏱️ Wypis możliwy jeszcze przez: ${timeStr}`,
        minutesLeftToCancel: minutesLeft
      };
    }

    return {
      canCancel: true,
      status: 'open',
      label: `Wypis do ${cancelDeadlineMinutes} min przed startem`,
      minutesLeftToCancel: minutesLeft
    };
  };

  const getProgrammedWorkout = (classItem: any, isoDate?: string, displayDate?: string) => {
    if (!classItem || !classItem.title) return null;
    const matchedRodzaj = rodzajeZajec.find((r: any) => (r.nazwa || '').trim().toLowerCase() === (classItem.title || '').trim().toLowerCase());
    if (!matchedRodzaj || !matchedRodzaj.programowanieTreningow || !Array.isArray(matchedRodzaj.programowanieList) || matchedRodzaj.programowanieList.length === 0) {
      return null;
    }
    const list = matchedRodzaj.programowanieList;
    if (list.length === 0) return null;

    const dayKeys = ['pon', 'wt', 'sr', 'czw', 'pt'];
    const weeklySlots: { key: string; dayIndex: number; start: string }[] = [];
    
    zapisaneZajecia
      .filter((z: any) => (z.title || '').trim().toLowerCase() === (classItem.title || '').trim().toLowerCase())
      .forEach((z: any) => {
        dayKeys.forEach((k, dIdx) => {
          if (z.days && z.days[k]) {
            weeklySlots.push({ key: k, dayIndex: dIdx, start: z.start || '00:00' });
          }
        });
      });

    weeklySlots.sort((a, b) => {
      if (a.dayIndex !== b.dayIndex) return a.dayIndex - b.dayIndex;
      return (a.start || '').localeCompare(b.start || '');
    });

    let targetDate: Date;
    if (isoDate && isoDate.includes('-')) {
      const [y, m, d] = isoDate.split('-').map(Number);
      targetDate = new Date(y, m - 1, d);
    } else if (displayDate && displayDate.includes('/')) {
      const [d, m] = displayDate.split('/').map(Number);
      const y = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
      targetDate = new Date(y, m - 1, d);
    } else {
      targetDate = new Date();
    }

    const baseDate = new Date(2026, 0, 5); 
    const diffMs = targetDate.getTime() - baseDate.getTime();
    const diffWeeks = Math.floor(diffMs / (7 * 24 * 60 * 60 * 1000));
    const dayOfWeek = targetDate.getDay();
    const currentDayIdx = dayOfWeek >= 1 && dayOfWeek <= 5 ? dayOfWeek - 1 : 0;

    const slotsCount = weeklySlots.length > 0 ? weeklySlots.length : 1;
    const currentSlotIndex = weeklySlots.findIndex(s => s.dayIndex === currentDayIdx && s.start === classItem.start);
    const safeSlotIdx = currentSlotIndex >= 0 ? currentSlotIndex : (currentDayIdx % slotsCount);

    const totalStep = Math.max(0, (diffWeeks * slotsCount) + safeSlotIdx);
    const workoutIndex = totalStep % list.length;
    
    return {
      index: workoutIndex + 1,
      total: list.length,
      workout: list[workoutIndex]
    };
  };

  const processWaitlistCutoffs = async (
    classes: any[],
    jednorazowe: any[],
    signupsMap: { [key: string]: any[] },
    overridesMap: { [key: string]: any },
    days: any[]
  ) => {
    const now = new Date();
    let hasChanges = false;

    for (const col of days) {
      const stdDnia = classes
        .filter((item: any) => item.days && item.days[col.key])
        .map((item: any) => {
          const classKey = `${item.id}_${col.date}`;
          const override = overridesMap[classKey];
          return override ? { ...item, ...override, classKey } : { ...item, classKey };
        });

      const jednorazDnia = jednorazowe
        .filter((item: any) => item.displayDate === col.date)
        .map((item: any) => {
          const classKey = `${item.id}_${col.date}`;
          const override = overridesMap[classKey];
          return override ? { ...item, ...override, classKey } : { ...item, classKey };
        });

      const allClasses = [...stdDnia, ...jednorazDnia];

      for (const cls of allClasses) {
        if (cls.isOdwołane || cls.isUsunięte) continue;

        const classSignups = signupsMap[cls.classKey] || [];
        const waitlistSignups = classSignups.filter((s: any) => s.status === 'krzesełko');

        if (waitlistSignups.length === 0) continue;

        const [dStr, mStr] = col.date.split('/');
        const classYear = col.fullDate ? col.fullDate.getFullYear() : now.getFullYear();
        const [sh = '00', sm = '00'] = (cls.start || '00:00').split(':');
        const classStartDateTime = new Date(classYear, parseInt(mStr) - 1, parseInt(dStr), parseInt(sh), parseInt(sm), 0);
        const diffMinutes = (classStartDateTime.getTime() - now.getTime()) / (1000 * 60);

        for (const wMember of waitlistSignups) {
          const cutoffMin = wMember.waitlist_cutoff_minutes !== undefined && wMember.waitlist_cutoff_minutes !== null 
            ? Number(wMember.waitlist_cutoff_minutes) 
            : 30;

          if (diffMinutes <= cutoffMin && diffMinutes >= 0) {
            hasChanges = true;
            const keysToDelete = getKeysVariants(cls.id, col.date, classYear);

            await supabase
              .from('zapisy_zajec')
              .delete()
              .in('class_key', keysToDelete)
              .eq('klient_id', Number(wMember.klient_id || wMember.id));

            const { data: clientData } = await supabase.from('klienci').select('*').eq('id', wMember.klient_id || wMember.id).maybeSingle();
            if (clientData) {
              let parsedKarnety = [];
              if (Array.isArray(clientData.karnetyKlubowicza)) parsedKarnety = clientData.karnetyKlubowicza;
              else if (typeof clientData.karnetyKlubowicza === 'string') {
                try { parsedKarnety = JSON.parse(clientData.karnetyKlubowicza); } catch(e) {}
              }

              const passIndex = parsedKarnety.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
              const bezWejscia = !!dostepObejmujeZajecia(clientData, cls.title, `${classYear}-${String(mStr).padStart(2, '0')}-${String(dStr).padStart(2, '0')}`);
              if (passIndex !== -1 && !bezWejscia) {
                const currentRemaining = parseInt(parsedKarnety[passIndex].pozostaloWejsc, 10) || 0;
                parsedKarnety[passIndex] = {
                  ...parsedKarnety[passIndex],
                  pozostaloWejsc: currentRemaining + 1,
                  zeroEntriesGraceUntil: null
                };
                await supabase.from('klienci').update({ karnetyKlubowicza: parsedKarnety }).eq('id', wMember.klient_id || wMember.id);
              }

              const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
              const dayName = dayNames[classStartDateTime.getDay()];
              const formattedDate = `${dayName}, ${col.date}.${classYear}`;
              const durationText = calculateDuration(cls.start, cls.end);

              await supabase.from('transakcje').insert([{
                klient_id: wMember.klient_id || wMember.id,
                typ_operacji: 'zajecia_wypis',
                class_key: cls.classKey,
                opis: `Automatyczne zwolnienie z krzesełka: ${cls.title} (${formattedDate} ${cls.start}-${cls.end || ''}, ${durationText}) - upłynął wybrany czas gotowości (${cutoffMin} min przed startem).${bezWejscia ? ' Bez zwrotu wejścia (dostęp dodatkowy).' : ' Zwrócono 1 wejście.'}`
              }]);
            }

            await sendPushNotification(wMember.klient_id || wMember.id, {
              title: `Zwolniono miejsce na liście rezerwowej: ${cls.title}`,
              body: `Zostałeś automatycznie wypisany z listy rezerwowej treningu ${cls.title} (${col.date} ${cls.start}), ponieważ do zajęć zostało mniej niż ${cutoffMin} min. Zwrócono wejście.`,
              url: '/'
            });

            await supabase.from('booking_logs').insert([{
              action_type: 'WAITLIST_CUTOFF_EXPIRED',
              status: 'SUCCESS',
              reason: `Klubowicz ID:${wMember.klient_id || wMember.id} usunięty z listy rezerwowej ${cls.classKey} (upłynął limit ${cutoffMin} min).`,
              rule_applied: 'waitlist_cutoff_auto_removal',
              payload: { class_key: cls.classKey, klient_id: wMember.klient_id || wMember.id, cutoff_minutes: cutoffMin }
            }]);
          }
        }
      }
    }

    return hasChanges;
  };

  // SAMOCZYNNE UZGADNIANIE WOLNYCH MIEJSC I AWANS Z LISTY REZERWOWEJ
  const processWaitlistPromotions = async (
    classes: any[],
    jednorazowe: any[],
    signupsMap: { [key: string]: any[] },
    overridesMap: { [key: string]: any },
    days: any[],
    clientsMap?: Map<number, any>
  ) => {
    const now = new Date();
    let hasPromotions = false;

    for (const col of days) {
      const stdDnia = classes
        .filter((item: any) => item.days && item.days[col.key])
        .map((item: any) => {
          const classKey = `${item.id}_${col.date}`;
          const override = overridesMap[classKey];
          return override ? { ...item, ...override, classKey } : { ...item, classKey };
        });

      const jednorazDnia = jednorazowe
        .filter((item: any) => item.displayDate === col.date)
        .map((item: any) => {
          const classKey = `${item.id}_${col.date}`;
          const override = overridesMap[classKey];
          return override ? { ...item, ...override, classKey } : { ...item, classKey };
        });

      const allClasses = [...stdDnia, ...jednorazDnia];

      for (const cls of allClasses) {
        if (cls.isOdwołane || cls.isUsunięte) continue;

        const classSignups = signupsMap[cls.classKey] || [];
        const listaGlowna = classSignups.filter((s: any) => s.status === 'zapisany');
        const rezerwa = classSignups.filter((s: any) => s.status === 'krzesełko');
        const limitZajec = cls.limit || 12;

        if (listaGlowna.length < limitZajec && rezerwa.length > 0) {
          const [dStr, mStr] = col.date.split('/');
          const classYear = col.fullDate ? col.fullDate.getFullYear() : now.getFullYear();
          const [sh = '00', sm = '00'] = (cls.start || '00:00').split(':');
          const classStartDateTime = new Date(classYear, parseInt(mStr) - 1, parseInt(dStr), parseInt(sh), parseInt(sm), 0);
          const diffMinutes = (classStartDateTime.getTime() - now.getTime()) / (1000 * 60);

          const posortowanaRezerwa = [...rezerwa].sort((a: any, b: any) => {
            if (a.created_at && b.created_at) return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
            return Number(a.zapis_id || a.id) - Number(b.zapis_id || b.id);
          });

          const wolneMiejsca = limitZajec - listaGlowna.length;
          const kandydaciDoAwansu = posortowanaRezerwa.slice(0, wolneMiejsca);

          for (const promotedUser of kandydaciDoAwansu) {
            const cutoffMin = promotedUser.waitlist_cutoff_minutes !== undefined && promotedUser.waitlist_cutoff_minutes !== null 
              ? Number(promotedUser.waitlist_cutoff_minutes) 
              : 30;

            if (diffMinutes > cutoffMin) {
              hasPromotions = true;
              const pClientId = Number(promotedUser.klient_id || promotedUser.id);
              const pZapisId = promotedUser.zapis_id;
              const allVariantKeys = getKeysVariants(cls.id, col.date, classYear);
              const clientFromMap = clientsMap?.get(pClientId);
              const promotedFullName = await resolveClientFullName(pClientId, clientFromMap || promotedUser);

              if (pZapisId) {
                await supabase.from('zapisy_zajec').update({ status: 'zapisany' }).eq('id', pZapisId);
              }
              await supabase.from('zapisy_zajec').update({ status: 'zapisany' }).in('class_key', allVariantKeys).eq('klient_id', pClientId);

              promotedUser.status = 'zapisany';

              await sendPushNotification(pClientId, {
                title: `Jesteś na liście głównej: ${cls.title}!`,
                body: `Zwolniło się miejsce! Zostałeś przeniesiony z listy rezerwowej na listę główną treningu ${cls.title} (${col.date} ${cls.start}).`,
                url: '/'
              });

              const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
              const dayOfWeekName = dayNames[classStartDateTime.getDay()];
              const formattedFullDate = `${dayOfWeekName}, ${col.date}.${classYear}`;
              const durationText = calculateDuration(cls.start, cls.end);

              await supabase.from('transakcje').insert([{ 
                klient_id: pClientId, 
                typ_operacji: 'awans_z_krzesełka', 
                class_key: cls.classKey, 
                opis: `${promotedFullName} - Automatyczny awans z listy rezerwowej na listę główną: ${cls.title} (${formattedFullDate} ${cls.start}-${cls.end || ''}, ${durationText}). Status: ✅ Lista główna.` 
              }]);
              
              await supabase.from('booking_logs').insert([{
                action_type: 'WAITLIST_PROMOTION',
                status: 'SUCCESS',
                reason: `${promotedFullName} (ID:${pClientId}) awansowany automatycznie w tle na listę główną w ${cls.classKey}`,
                rule_applied: 'waitlist_background_promotion',
                payload: { klient_id: pClientId, klient_nazwa: promotedFullName, class_key: cls.classKey, zapis_id: pZapisId }
              }]);
            }
          }
        }
      }
    }

    return hasPromotions;
  };

  // AUTOMATYCZNE ODWOŁYWANIE ZAJĘĆ (DZIAŁA JEDNORAZOWO DLA KAŻDEJ ROLI — RĘCZNE PRZYWRÓCENIE PRZEZ ADMINA JEST NADRZĘDNE)
  const processAutoCancellations = async (
    classes: any[],
    jednorazowe: any[],
    signupsMap: { [key: string]: any[] },
    overridesMap: { [key: string]: any },
    rules: any,
    days: any[],
    manuallyRestoredKeys: Set<string> = new Set()
  ) => {
    const now = new Date();
    let hasChanges = false;

    for (const col of days) {
      const stdDnia = classes
        .filter((item: any) => item.days && item.days[col.key])
        .map((item: any) => {
          const classKey = `${item.id}_${col.date}`;
          const override = overridesMap[classKey];
          return override ? { ...item, ...override, classKey } : { ...item, classKey };
        });

      const jednorazDnia = jednorazowe
        .filter((item: any) => item.displayDate === col.date)
        .map((item: any) => {
          const classKey = `${item.id}_${col.date}`;
          const override = overridesMap[classKey];
          return override ? { ...item, ...override, classKey } : { ...item, classKey };
        });

      const allClasses = [...stdDnia, ...jednorazDnia];

      for (const cls of allClasses) {
        const classYear = col.fullDate ? col.fullDate.getFullYear() : now.getFullYear();
        const allVariantKeys = getKeysVariants(cls.id, col.date, classYear);
        const isManuallyRestored = allVariantKeys.some(vk => manuallyRestoredKeys.has(vk));

        if (cls.isOdwołane || cls.isUsunięte || cls.prevent_auto_cancel || cls.manual_restore || isManuallyRestored) continue;

        const trainingName = (cls.title || '').trim();
        let minRequired = rules.min_participants;
        if (rules.min_participants_per_class) {
          const foundKey = Object.keys(rules.min_participants_per_class).find(k => areClassNamesMatching(k, trainingName));
          if (foundKey && rules.min_participants_per_class[foundKey] !== null && rules.min_participants_per_class[foundKey] !== undefined) {
            minRequired = rules.min_participants_per_class[foundKey];
          }
        }

        let deadlineMins = rules.auto_cancel_deadline_minutes;
        if (rules.auto_cancel_deadline_per_class) {
          const foundKey = Object.keys(rules.auto_cancel_deadline_per_class).find(k => areClassNamesMatching(k, trainingName));
          if (foundKey && rules.auto_cancel_deadline_per_class[foundKey] !== null && rules.auto_cancel_deadline_per_class[foundKey] !== undefined) {
            deadlineMins = rules.auto_cancel_deadline_per_class[foundKey];
          }
        }

        if (minRequired && minRequired > 0 && deadlineMins !== null && deadlineMins !== undefined && deadlineMins > 0) {
          const [dStr, mStr] = col.date.split('/');
          const [sh = '00', sm = '00'] = (cls.start || '00:00').split(':');
          const classStartDateTime = new Date(classYear, parseInt(mStr) - 1, parseInt(dStr), parseInt(sh), parseInt(sm), 0);
          const diffMinutes = (classStartDateTime.getTime() - now.getTime()) / (1000 * 60);

          if (diffMinutes <= deadlineMins) {
            const classSignupsFromMap = signupsMap[cls.classKey] || [];
            const activeSignupsFromMap = classSignupsFromMap.filter((s: any) => s.status === 'zapisany');

            if (activeSignupsFromMap.length >= minRequired) {
              continue;
            }

            // Ochrona w bazie przed wielokrotnym odwołaniem tego samego terminu (oraz po ręcznym przywróceniu przez Admina)
            const { data: existingCancelOrRestoreLog } = await supabase
              .from('booking_logs')
              .select('id')
              .in('action_type', ['CLASS_AUTO_CANCELLED', 'CLASS_AUTO_CANCELLED_ON_UNENROLL', 'CLASS_MANUAL_RESTORED'])
              .in('rule_applied', allVariantKeys.map(vk => `auto_cancel_guard_${vk}`))
              .limit(1);

            if (existingCancelOrRestoreLog && existingCancelOrRestoreLog.length > 0) {
              continue;
            }

            const { data: liveDbParticipants, error: liveDbErr } = await supabase
              .from('zapisy_zajec')
              .select('*')
              .in('class_key', allVariantKeys);

            if (liveDbErr || !liveDbParticipants) {
              continue;
            }

            const activeSignups = liveDbParticipants.filter((s: any) => s.status === 'zapisany');

            if (activeSignups.length < minRequired) {
              // Odwołanie przez funkcję w bazie – baza sama sprawdza termin, minimum osób i ręczne przywrócenie
              const { data: odwolano, error: odwErr } = await supabase.rpc('odwolaj_zajecia_za_malo_osob', {
                p_klucze: allVariantKeys, p_tytul: cls.title || '', p_start: cls.start, p_end: cls.end, p_trainer: cls.trainer, p_limit: cls.limit
              });
              if (odwErr?.code === 'PGRST202') {
                // funkcji jeszcze nie ma w bazie – stary sposób
                await supabase.from('nadpisania_zajec').delete().in('class_key', allVariantKeys);
                const rowsToInsert = allVariantKeys.map(vKey => ({
                  class_key: vKey,
                  start: cls.start,
                  end: cls.end,
                  trainer: cls.trainer,
                  limit: cls.limit,
                  is_odwolane: true,
                  is_usuniete: false
                }));
                await supabase.from('nadpisania_zajec').insert(rowsToInsert);
              } else if (odwErr || odwolano !== true) {
                continue;
              }
              hasChanges = true;

              const participantIds: number[] = [];
              const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
              const dayName = dayNames[classStartDateTime.getDay()];
              const formattedDate = `${dayName}, ${col.date}.${classYear}`;
              const durationText = calculateDuration(cls.start, cls.end);

              for (const participant of liveDbParticipants) {
                const pId = participant.klient_id || participant.id;
                participantIds.push(pId);
                const { data: clientData } = await supabase.from('klienci').select('*').eq('id', pId).maybeSingle();
                if (clientData) {
                  let parsedKarnety = [];
                  if (Array.isArray(clientData.karnetyKlubowicza)) parsedKarnety = clientData.karnetyKlubowicza;
                  else if (typeof clientData.karnetyKlubowicza === 'string') {
                    try { parsedKarnety = JSON.parse(clientData.karnetyKlubowicza); } catch(e) {}
                  }

                  const passIndex = parsedKarnety.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
                  const bezWejscia = !!dostepObejmujeZajecia(clientData, cls.title, `${classYear}-${String(mStr).padStart(2, '0')}-${String(dStr).padStart(2, '0')}`);
                  if (passIndex !== -1 && !bezWejscia) {
                    const currentRemaining = parseInt(parsedKarnety[passIndex].pozostaloWejsc, 10) || 0;
                    parsedKarnety[passIndex] = {
                      ...parsedKarnety[passIndex],
                      pozostaloWejsc: currentRemaining + 1,
                      zeroEntriesGraceUntil: null
                    };
                    await supabase.from('klienci').update({ karnetyKlubowicza: parsedKarnety }).eq('id', pId);
                  }

                  await supabase.from('transakcje').insert([{
                    klient_id: pId,
                    typ_operacji: 'zajecia_wypis',
                    class_key: cls.classKey,
                    opis: `Automatyczne odwołanie zajęć: ${cls.title} (${formattedDate} ${cls.start}-${cls.end || ''}, ${durationText}) z powodu zbyt małej liczby osób (${activeSignups.length}/${minRequired}).${bezWejscia ? ' Bez zwrotu wejścia (dostęp dodatkowy).' : ' Zwrócono 1 wejście.'}`
                  }]);
                }
              }

              if (participantIds.length > 0) {
                await sendPushNotification(participantIds, {
                  title: `Odwołano trening: ${cls.title}`,
                  body: `Trening ${cls.title} w dniu ${col.date} o godz. ${cls.start} został odwołany z powodu zbyt małej liczby uczestników (${activeSignups.length}/${minRequired}). Zwrócono wejście.`,
                  url: '/'
                });
              }

              await supabase.from('zapisy_zajec').delete().in('class_key', allVariantKeys);

              await supabase.from('booking_logs').insert([{
                action_type: 'CLASS_AUTO_CANCELLED',
                status: 'SUCCESS',
                reason: `Zajęcia ${cls.title} (${cls.classKey}) odwołane automatycznie (${activeSignups.length}/${minRequired} os.). Wypisano ${liveDbParticipants.length} osób i zwrócono wejścia.`,
                rule_applied: `auto_cancel_guard_${cls.classKey}`,
                payload: { class_key: cls.classKey, participants_count: activeSignups.length, min_required: minRequired }
              }]);
            }
          }
        }
      }
    }

    return hasChanges;
  };

  const checkAndTriggerImmediateAutoCancel = async (
    classItem: any,
    displayDate: string,
    currentRemainingSignups: any[]
  ) => {
    const wBazie = await automatyPoWypisie(classItem, displayDate, true);
    if (wBazie) return wBazie.odwolano;
    if (!classItem || classItem.isOdwołane || classItem.isUsunięte || classItem.prevent_auto_cancel || classItem.manual_restore) return false;
    
    const trainingName = (classItem.title || '').trim();
    let minRequired = bookingRules.min_participants;
    if (bookingRules.min_participants_per_class) {
      const foundKey = Object.keys(bookingRules.min_participants_per_class).find(k => areClassNamesMatching(k, trainingName));
      if (foundKey && bookingRules.min_participants_per_class[foundKey] !== null && bookingRules.min_participants_per_class[foundKey] !== undefined) {
        minRequired = bookingRules.min_participants_per_class[foundKey];
      }
    }

    let deadlineMins = bookingRules.auto_cancel_deadline_minutes;
    if (bookingRules.auto_cancel_deadline_per_class) {
      const foundKey = Object.keys(bookingRules.auto_cancel_deadline_per_class).find(k => areClassNamesMatching(k, trainingName));
      if (foundKey && bookingRules.auto_cancel_deadline_per_class[foundKey] !== null && bookingRules.auto_cancel_deadline_per_class[foundKey] !== undefined) {
        deadlineMins = bookingRules.auto_cancel_deadline_per_class[foundKey];
      }
    }

    if (minRequired && minRequired > 0 && deadlineMins !== null && deadlineMins !== undefined && deadlineMins > 0) {
      const activeSignupsRemaining = (currentRemainingSignups || []).filter((s: any) => s.status === 'zapisany');
      if (activeSignupsRemaining.length >= minRequired) {
        return false;
      }

      let d = 1, m = 1;
      if (displayDate.includes('/')) {
        [d, m] = displayDate.split('/').map(Number);
      } else if (displayDate.includes('-')) {
        const p = displayDate.split('-').map(Number);
        m = p[1];
        d = p[2];
      }
      const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
      const [sh = '00', sm = '00'] = (classItem.start || '00:00').split(':');
      const classStartDateTime = new Date(classYear, m - 1, d, parseInt(sh), parseInt(sm), 0);
      const now = new Date();
      const diffMinutes = (classStartDateTime.getTime() - now.getTime()) / (1000 * 60);

      if (diffMinutes <= deadlineMins) {
        const classKey = `${classItem.id}_${displayDate}`;
        const allVariantKeys = getKeysVariants(classItem.id, displayDate, classYear);

        // Jeśli zajęcia były już wcześniej automatycznie odwołane i ręcznie przywrócone przez Admina -> NIE odwołuj ponownie
        const { data: existingRestoreOrCancel } = await supabase
          .from('booking_logs')
          .select('id')
          .in('action_type', ['CLASS_AUTO_CANCELLED', 'CLASS_AUTO_CANCELLED_ON_UNENROLL', 'CLASS_MANUAL_RESTORED'])
          .in('rule_applied', allVariantKeys.map(vk => `auto_cancel_guard_${vk}`))
          .limit(1);

        if (existingRestoreOrCancel && existingRestoreOrCancel.length > 0) {
          return false;
        }

        // Odwołanie przez funkcję w bazie – baza sama sprawdza termin, minimum osób i ręczne przywrócenie
        const { data: odwolano, error: odwErr } = await supabase.rpc('odwolaj_zajecia_za_malo_osob', {
          p_klucze: allVariantKeys, p_tytul: classItem.title || '', p_start: classItem.start, p_end: classItem.end, p_trainer: classItem.trainer, p_limit: classItem.limit || 12
        });
        if (odwErr?.code === 'PGRST202') {
          // funkcji jeszcze nie ma w bazie – stary sposób
          await supabase.from('nadpisania_zajec').delete().in('class_key', allVariantKeys);
          const rowsToInsert = allVariantKeys.map(vKey => ({
            class_key: vKey,
            start: classItem.start,
            end: classItem.end,
            trainer: classItem.trainer,
            limit: classItem.limit || 12,
            is_odwolane: true,
            is_usuniete: false
          }));
          await supabase.from('nadpisania_zajec').insert(rowsToInsert);
        } else if (odwErr || odwolano !== true) {
          return false;
        }

        const participantIds: number[] = [];
        const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
        const dayName = dayNames[classStartDateTime.getDay()];
        const formattedDate = `${dayName}, ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${classYear}`;
        const durationText = calculateDuration(classItem.start, classItem.end);

        for (const participant of currentRemainingSignups) {
          const pId = participant.klient_id || participant.id;
          participantIds.push(pId);
          const { data: clientData } = await supabase.from('klienci').select('*').eq('id', pId).maybeSingle();
          if (clientData) {
            let parsedKarnety = [];
            if (Array.isArray(clientData.karnetyKlubowicza)) parsedKarnety = clientData.karnetyKlubowicza;
            else if (typeof clientData.karnetyKlubowicza === 'string') {
              try { parsedKarnety = JSON.parse(clientData.karnetyKlubowicza); } catch(e) {}
            }

            const passIndex = parsedKarnety.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
            const bezWejscia = !!dostepObejmujeZajecia(clientData, classItem.title, `${classYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
            if (passIndex !== -1 && !bezWejscia) {
              const currentRemaining = parseInt(parsedKarnety[passIndex].pozostaloWejsc, 10) || 0;
              parsedKarnety[passIndex] = {
                ...parsedKarnety[passIndex],
                pozostaloWejsc: currentRemaining + 1,
                zeroEntriesGraceUntil: null
              };
              await supabase.from('klienci').update({ karnetyKlubowicza: parsedKarnety }).eq('id', pId);
            }

            await supabase.from('transakcje').insert([{
              klient_id: pId,
              typ_operacji: 'zajecia_wypis',
              class_key: classKey,
              opis: `Automatyczne odwołanie zajęć: ${classItem.title} (${formattedDate} ${classItem.start}-${classItem.end || ''}, ${durationText}) po wypisaniu uczestnika (pozostało: ${activeSignupsRemaining.length}/${minRequired} os.).${bezWejscia ? ' Bez zwrotu wejścia (dostęp dodatkowy).' : ' Zwrócono 1 wejście.'}`
            }]);
          }
        }

        if (participantIds.length > 0) {
          await sendPushNotification(participantIds, {
            title: `Odwołano trening: ${classItem.title}`,
            body: `Trening ${classItem.title} w dniu ${displayDate} o godz. ${classItem.start} został automatycznie odwołany z powodu zbyt małej liczby osób (${activeSignupsRemaining.length}/${minRequired}). Zwrócono wejście.`,
            url: '/'
          });
        }

        await supabase.from('zapisy_zajec').delete().in('class_key', allVariantKeys);

        await supabase.from('booking_logs').insert([{
          action_type: 'CLASS_AUTO_CANCELLED_ON_UNENROLL',
          status: 'SUCCESS',
          reason: `Zajęcia ${classItem.title} (${classKey}) odwołane natychmiast po wypisaniu uczestnika (${activeSignupsRemaining.length}/${minRequired} os.). Wypisano ${currentRemainingSignups.length} osób i zwrócono wejścia.`,
          rule_applied: `auto_cancel_guard_${classKey}`,
          payload: { class_key: classKey, participants_count: activeSignupsRemaining.length, min_required: minRequired }
        }]);

        return true;
      }
    }
    return false;
  };

  // rodzaj: 'za_malo' – za mało chętnych (zapisanych / minimum), 'klub' – odwołane ręcznie przez klub
  type StatusOdwolania = { isAutoCancelled: boolean; reason: string; rodzaj?: 'za_malo' | 'klub'; zapisanych?: number; minimum?: number };
  const checkClassAutoCancellation = (classItem: any, displayDate: string, signups: any[]): StatusOdwolania => {
    if (!classItem || classItem.isUsunięte) return { isAutoCancelled: false, reason: '' };
    if (classItem.isOdwołane) {
      const info = classItem.odwolanieZaMaloOsob;
      return info
        ? { isAutoCancelled: true, rodzaj: 'za_malo', zapisanych: info.zapisanych, minimum: info.minimum,
            reason: `Zajęcia odwołane – za mało chętnych (zapisanych ${info.zapisanych}, minimum ${info.minimum}).` }
        : { isAutoCancelled: true, rodzaj: 'klub', reason: 'Zajęcia odwołane przez klub.' };
    }
    
    if (classItem.prevent_auto_cancel || classItem.manual_restore) {
      return { isAutoCancelled: false, reason: '' };
    }

    const trainingName = (classItem.title || '').trim();
    let minRequired = bookingRules.min_participants;
    if (bookingRules.min_participants_per_class) {
      const foundKey = Object.keys(bookingRules.min_participants_per_class).find(k => areClassNamesMatching(k, trainingName));
      if (foundKey && bookingRules.min_participants_per_class[foundKey] !== null && bookingRules.min_participants_per_class[foundKey] !== undefined) {
        minRequired = bookingRules.min_participants_per_class[foundKey];
      }
      }
    let deadlineMins = bookingRules.auto_cancel_deadline_minutes;
    if (bookingRules.auto_cancel_deadline_per_class) {
      const foundKey = Object.keys(bookingRules.auto_cancel_deadline_per_class).find(k => areClassNamesMatching(k, trainingName));
      if (foundKey && bookingRules.auto_cancel_deadline_per_class[foundKey] !== null && bookingRules.auto_cancel_deadline_per_class[foundKey] !== undefined) {
        deadlineMins = bookingRules.auto_cancel_deadline_per_class[foundKey];
      }
    }

    if (minRequired && minRequired > 0 && deadlineMins !== null && deadlineMins !== undefined && deadlineMins > 0) {
      let d = 1, m = 1;
      if (displayDate.includes('/')) {
        [d, m] = displayDate.split('/').map(Number);
      } else if (displayDate.includes('-')) {
        const p = displayDate.split('-').map(Number);
        m = p[1];
        d = p[2];
      }
      const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
      const [sh = '00', sm = '00'] = (classItem.start || '00:00').split(':');
      const classStartDateTime = new Date(classYear, m - 1, d, parseInt(sh), parseInt(sm), 0);
      const now = new Date();
      const diffMinutes = (classStartDateTime.getTime() - now.getTime()) / (1000 * 60);

      if (diffMinutes <= deadlineMins) {
        const activeCount = Array.isArray(signups) ? signups.filter(s => s.status === 'zapisany').length : 0;
        if (activeCount < minRequired) {
          return {
            isAutoCancelled: true,
            rodzaj: 'za_malo',
            zapisanych: activeCount,
            minimum: minRequired,
            reason: `Zajęcia odwołane – za mało chętnych (zapisanych ${activeCount}, minimum ${minRequired}).`
          };
        }
      }
    }
    return { isAutoCancelled: false, reason: '' };
  };

  const isBirthdayOnDate = (birthDateStr?: string, classDisplayDate?: string, classIsoDate?: string) => {
    if (!birthDateStr) return false;
    let bDay: number | null = null;
    let bMonth: number | null = null;

    if (birthDateStr.includes('-')) {
      const parts = birthDateStr.split('-');
      if (parts.length === 3) {
        bMonth = parseInt(parts[1], 10);
        bDay = parseInt(parts[2], 10);
      }
    } else if (birthDateStr.includes('.')) {
      const parts = birthDateStr.split('.');
      if (parts.length >= 2) {
        bDay = parseInt(parts[0], 10);
        bMonth = parseInt(parts[1], 10);
      }
    } else if (birthDateStr.includes('/')) {
      const parts = birthDateStr.split('/');
      if (parts.length >= 2) {
        bDay = parseInt(parts[0], 10);
        bMonth = parseInt(parts[1], 10);
      }
    }

    if (bDay === null || bMonth === null || isNaN(bDay) || isNaN(bMonth)) return false;

    let cDay: number | null = null;
    let cMonth: number | null = null;

    if (classDisplayDate && classDisplayDate.includes('/')) {
      const parts = classDisplayDate.split('/');
      cDay = parseInt(parts[0], 10);
      cMonth = parseInt(parts[1], 10);
    } else if (classIsoDate && classIsoDate.includes('-')) {
      const parts = classIsoDate.split('-');
      cMonth = parseInt(parts[1], 10);
      cDay = parseInt(parts[2], 10);
    }

    if (cDay === null || cMonth === null || isNaN(cDay) || isNaN(cMonth)) return false;

    return bDay === cDay && bMonth === cMonth;
  };

  const isContractPass = (k: any) => {
    if (!k) return false;
    const lower = (k.nazwa || k.pass || '').toLowerCase();
    const typ = (k.typKarnetu || k.typ_karnetu || '').toLowerCase();
    return k.isContract12M === true || typ.includes('umowa') || lower.includes('umowa');
  };

  const isTimePass = (k: any) => {
    if (!k) return false;
    if (isContractPass(k)) return true;
    const lower = (k.nazwa || k.pass || '').toLowerCase();
    const typ = (k.typKarnetu || k.typ_karnetu || '').toLowerCase();
    if (typ === 'na czas' || typ.includes('czas')) return true;
    if (lower.includes('open') || lower.includes('miesiąc') || lower.includes('miesiac') || lower.includes('rok') || lower.includes('czasowy')) {
      if (typ === 'na ilość treningów' || typ.includes('ilość') || typ.includes('trening')) return false;
      return true;
    }
    return false;
  };

  const isQuantityPass = (k: any) => {
    if (!k) return false;
    if (isTimePass(k)) return false;
    const typ = (k.typKarnetu || k.typ_karnetu || '').toLowerCase();
    if (typ === 'na ilość treningów' || typ.includes('ilość') || typ.includes('trening')) return true;
    return k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined;
  };

  // HELPER: WERYFIKACJA CZY KARNET OBOWIĄZUJE W KONKRETNYM DNIU ZAJĘĆ (waznyOd <= dataZajec <= waznyDo + brak zawieszenia + dostępne wejścia)
  const isPassValidForClassDate = (k: any, targetClassDateStr: string, todayDateStr: string): boolean => {
    if (!k) return false;

    const passStart = getPassStartDate(k);
    if (passStart && targetClassDateStr && targetClassDateStr < passStart) {
      return false;
    }

    if (!isContractPass(k)) {
      if (k.waznyDo && k.waznyDo < todayDateStr) return false;
      if (k.waznyDo && targetClassDateStr && k.waznyDo < targetClassDateStr) return false;
    }

    if (isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined) {
      if (parseInt(k.pozostaloWejsc, 10) <= 0) return false;
    }

    if (k.zawieszonyOd && targetClassDateStr) {
      const sOd = k.zawieszonyOd;
      const sDo = k.zawieszonyDo || '9999-12-31';
      if (targetClassDateStr >= sOd && targetClassDateStr <= sDo) return false;
    }

    return true;
  };

  // NALICZANIE CIĄGŁOŚCI: WYKLUCZAMY KARNETY <= 150 ZŁ
  const calculateContinuityDiscount = (client: any, basePriceToCheck?: number) => {
    if (!client) return { hasContinuity: false, percent: 0, label: '0% (Brak)' };
    if (client.hasLostContinuity === true || client.hasLostContinuity === 'true') {
      return { hasContinuity: false, percent: 0, label: '0% (Ciągłość przerwana)' };
    }
    if (basePriceToCheck !== undefined && basePriceToCheck <= 150) {
      return { hasContinuity: false, percent: 0, label: '0% (Karnet ≤ 150 zł - brak rabatu ciągłości)' };
    }
    const karnety = client.karnetyKlubowicza || [];
    if (karnety.length === 0) return { hasContinuity: false, percent: 0, label: '0% (Pierwszy zakup)' };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayIsoDate = today.toISOString().split('T')[0];

    let isContinuous = false;
    for (const k of karnety) {
      const passPrice = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
      if (passPrice <= 150) continue;

      if (k.waznyDo) {
        const expDate = new Date(k.waznyDo);
        expDate.setHours(0, 0, 0, 0);
        const diffDays = Math.floor((today.getTime() - expDate.getTime()) / (1000 * 60 * 60 * 24));
        
        if (diffDays <= 1) {
          if (isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined && k.pozostaloWejsc <= 0) {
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

    const validPassesForCount = karnety.filter((k: any) => {
      const price = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
      return price > 150;
    });
    const liczbaKarnetow = validPassesForCount.length || 1;
    let rabatProcent = 0;

    if (liczbaKarnetow === 1) {
      rabatProcent = 2;
    } else if (liczbaKarnetow === 2) {
      rabatProcent = 4;
    } else if (liczbaKarnetow >= 3) {
      rabatProcent = Math.min(25, 4 + (liczbaKarnetow - 2) * 1);
    }

    return {
      hasContinuity: true,
      percent: rabatProcent,
      label: `${rabatProcent}% (Ciągłość: ${liczbaKarnetow} ${liczbaKarnetow === 1 ? 'karnet' : 'karnety'})`
    };
  };

  const getEffectiveDiscount = (client: any, isContract: boolean = false, basePriceToCheck?: number) => {
    if (!client) return { percent: 0, label: '', type: 'none' };
    if (basePriceToCheck !== undefined && basePriceToCheck <= 150) {
      return { percent: 0, label: '', type: 'none' };
    }
    const manualDiscountVal = client.discount ? parseFloat(String(client.discount).replace(/[^0-9.]/g, '')) : 0;
    if (manualDiscountVal > 0) {
      return { percent: manualDiscountVal, label: `(-${manualDiscountVal}% rabat ręczny)`, type: 'manual' };
    }
    if (isContract) return { percent: 0, label: '', type: 'none' };
    const continuityInfo = calculateContinuityDiscount(client, basePriceToCheck);
    if (continuityInfo.hasContinuity && continuityInfo.percent > 0) {
      return { percent: continuityInfo.percent, label: `(-${continuityInfo.percent}% ciągłość)`, type: 'system' };
    }
    return { percent: 0, label: '', type: 'none' };
  };

  // Lista zajęć z niesprawdzoną obecnością – odświeżana po każdej zmianie zapisów (także po zaznaczeniu obecności).
  // Gdy funkcji w bazie jeszcze nie ma albo baza odmówi, tabelka się nie pokazuje.
  useEffect(() => {
    if (appRole !== 'admin' && appRole !== 'trener') return; // klubowicz: tabelka i tak się nie pokazuje
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc('obecnosci_niesprawdzone', { p_dni: 14 });
      setNiesprawdzoneObecnosci(!error && Array.isArray(data) ? data : []);
    }, 800);
    return () => clearTimeout(t);
  }, [appRole, zapisyNaZajecia]);

  // Kliknięcie w zajęcia w tabelce: przejście do tygodnia tych zajęć i otwarcie okna z listą obecności
  const otworzZajeciaDoObecnosci = (z: any) => {
    const [y, m, d] = String(z.data || '').split('-').map(Number);
    if (!y || !m || !d) return;
    const displayDate = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
    const isoDate = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const zid = String(z.zajecia_id || '');
    const baza = zid.startsWith('j_')
      ? jednorazoweZajecia.find((i: any) => String(i.id) === zid)
      : zapisaneZajecia.find((i: any) => String(i.id) === zid);
    if (!baza) {
      showToast('Nie znaleziono tych zajęć w grafiku. Odśwież stronę.', 'warning');
      return;
    }
    const nadpisanie = nadpisaneZajeciaDni[`${zid}_${displayDate}`];
    const item = nadpisanie ? { ...baza, ...nadpisanie } : baza;
    setSelectedWeekDate(new Date(y, m - 1, d, 12));
    if (appRole === 'admin') setAdminViewTab('grafik');
    setSelectedClass({
      ...item,
      displayDate,
      isoDate,
      durationText: calculateDuration(item.start, item.end),
      programmedWorkout: getProgrammedWorkout(item, isoDate, displayDate)
    });
    setIsSearchingClient(false);
    setSearchClientQuery('');
  };

  const shiftWeek = (direction: number) => {
    const newDate = new Date(selectedWeekDate);
    newDate.setDate(newDate.getDate() + (direction * 7));
    setSelectedWeekDate(newDate);
  };

  const handleDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.value) {
      setSelectedWeekDate(new Date(e.target.value));
    }
  };

  const toggleDay = (dateStr: string) => setExpandedDays(prev => ({ ...prev, [dateStr]: !prev[dateStr] }));

  const openProfile = (client: any) => {
    setProfileClient(client);
  };

  const getMonday = (d: Date) => {
    const dCopy = new Date(d);
    const day = dCopy.getDay();
    if (day === 6) { dCopy.setDate(dCopy.getDate() + 2); } else if (day === 0) { dCopy.setDate(dCopy.getDate() + 1); }
    const currentDayOfWeek = dCopy.getDay();
    const diff = dCopy.getDate() - currentDayOfWeek + (currentDayOfWeek === 0 ? -6 : 1);
    return new Date(dCopy.setDate(diff));
  };

  const getTopBorderColor = (title: string, isOdwolane: boolean, isUsunięte: boolean) => {
    if (isOdwolane || isUsunięte) return '#fda4af';
    if (!title) return '#0284c7';
    const found = rodzajeZajec.find(r => r.nazwa?.trim().toLowerCase() === title?.trim().toLowerCase());
    if (found && found.kolor) {
      return found.kolor;
    }
    const colorPalette = ['#2563eb', '#9333ea', '#16a34a', '#dc2626', '#d97706', '#0d9488', '#c026d3'];
    let hash = 0;
    for (let i = 0; i < title.length; i++) {
      hash = title.charCodeAt(i) + ((hash << 5) - hash);
    }
    return colorPalette[Math.abs(hash) % colorPalette.length];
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

  const nextMonth = () => {
    if (!calendarViewDate) return;
    setCalendarViewDate(new Date(calendarViewDate.getFullYear(), calendarViewDate.getMonth() + 1, 1));
  };

  const prevMonth = () => {
    if (!calendarViewDate) return;
    setCalendarViewDate(new Date(calendarViewDate.getFullYear(), calendarViewDate.getMonth() - 1, 1));
  };

  const monthNames = ["Styczeń", "Luty", "Marzec", "Kwiecień", "Maj", "Czerwiec", "Lipiec", "Sierpień", "Wrzesień", "Październik", "Listopad", "Grudzień"];

  const isFetchingRef = useRef(false);

  // Umowy z nieopłaconą ratą (blokada 4. dnia, wypisanie 6. dnia) – wykonuje serwer: funkcja umowy_nieoplacone w bazie.

  // SZYBKIE ODŚWIEŻANIE SAMYCH WYDARZEŃ ODLICZAJĄCYCH
  const reloadCountdownsOnly = async (roleOverride?: 'admin' | 'trener' | 'klubowicz', clientIdOverride?: number | null, emailOverride?: string | null) => {
    try {
      const todayNow = new Date();
      const todayIsoNow = `${todayNow.getFullYear()}-${String(todayNow.getMonth() + 1).padStart(2, '0')}-${String(todayNow.getDate()).padStart(2, '0')}`;
      const { data, error } = await supabase
        .from('odliczanie_wydarzen')
        .select('*')
        .gte('data_wydarzenia', todayIsoNow)
        .order('data_wydarzenia', { ascending: true })
        .order('created_at', { ascending: true });

      if (error || !data) return;

      const activeRole = roleOverride || appRole;
      const activeClientId = clientIdOverride !== undefined ? clientIdOverride : currentUser?.id;
      const activeEmail = (emailOverride !== undefined ? emailOverride : currentUser?.email || '').toLowerCase().trim();

      const visibleEvents = data
        .filter((ev: any) => {
          if (!ev.data_wydarzenia || ev.data_wydarzenia < todayIsoNow) return false;
          if (ev.is_global) return true;
          if (activeClientId && ev.klient_id && String(ev.klient_id) === String(activeClientId)) return true;
          if (activeEmail && ev.created_by_email && ev.created_by_email.toLowerCase().trim() === activeEmail) return true;
          return false;
        })
        .sort((a: any, b: any) => {
          const cmp = String(a.data_wydarzenia).localeCompare(String(b.data_wydarzenia));
          if (cmp !== 0) return cmp;
          return String(a.created_at || '').localeCompare(String(b.created_at || ''));
        });

      setCountdownEvents(visibleEvents);
    } catch (e) {}
  };

  const loadData = async () => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;

    try {
      const nowInit = new Date();
      const todayIsoInit = `${nowInit.getFullYear()}-${String(nowInit.getMonth() + 1).padStart(2, '0')}-${String(nowInit.getDate()).padStart(2, '0')}`;

      // RÓWNOLEGŁE POBIERANIE PEŁNYCH DANYCH BEZ UCINANIA ŻADNYCH REKORDÓW (zapisy_zajec, klienci, grafik, wydarzenia)
      const [
        rulesRes,
        sessionRes,
        trenerzyData,
        karnetyDefData,
        klienciData,
        ogloszeniaData,
        szablonyData,
        rawJednorazoweData,
        nadpisaniaData,
        zapisyData,
        rodzajeData,
        rawWydarzeniaData,
        limityKlubowiczowData,
        countdownRes,
        manualRestoreLogsRes,
        odwolaniaPowodyRes
      ] = await Promise.all([
        supabase.from('club_booking_rules').select('*').order('created_at', { ascending: false }).limit(1).maybeSingle(),
        supabase.auth.getSession(),
        fetchAllFromSupabase('trenerzy', 'id', true, 10),
        fetchAllFromSupabase('karnety', 'id', true, 10),
        // PRYWATNOŚĆ: o innych osobach tylko imię, nazwisko, zdjęcie (trener – też karnet i portfel uczestników)
        pobierzListeKlientow(supabase).then(lista => lista ?? fetchAllFromSupabase('klienci', 'id', true, 50)),
        fetchAllFromSupabase('ogloszenia', 'id', false, 10),
        fetchAllFromSupabase('grafik_zajec', 'id', true, 10),
        fetchAllFromSupabase('zajecia_jednorazowe', 'id', true, 50),
        fetchAllFromSupabase('nadpisania_zajec', 'id', false, 20),
        fetchAllFromSupabase(
          'zapisy_zajec',
          'id',
          true,
          100,
          'id, class_key, klient_id, status, waitlist_cutoff_minutes, obecny, nieobecny, created_at'
        ),
        fetchAllFromSupabase('rodzaje_zajec', 'id', true, 10),
        fetchAllFromSupabase('wydarzenia_kilkudniowe', 'date_from', true, 50),
        fetchAllFromSupabase('indywidualne_limity_zapisow', 'created_at', false, 10),
        supabase.from('odliczanie_wydarzen').select('*').gte('data_wydarzenia', todayIsoInit).order('data_wydarzenia', { ascending: true }).order('created_at', { ascending: true }),
        supabase.from('booking_logs').select('rule_applied, payload').eq('action_type', 'CLASS_MANUAL_RESTORED').order('created_at', { ascending: false }).limit(500),
        // powód odwołania na kafelku: zajęcia odwołane z powodu małej liczby osób (zapisanych / minimum)
        supabase.rpc('grafik_odwolania_powody')
      ]);

      const manuallyRestoredKeysSet = new Set<string>();
      if (manualRestoreLogsRes?.data) {
        manualRestoreLogsRes.data.forEach((logItem: any) => {
          if (logItem.rule_applied && String(logItem.rule_applied).startsWith('auto_cancel_guard_')) {
            manuallyRestoredKeysSet.add(String(logItem.rule_applied).replace('auto_cancel_guard_', ''));
          }
          if (Array.isArray(logItem.payload?.variant_keys)) {
            logItem.payload.variant_keys.forEach((vk: string) => manuallyRestoredKeysSet.add(vk));
          }
          if (logItem.payload?.class_key) {
            manuallyRestoredKeysSet.add(String(logItem.payload.class_key));
          }
        });
      }

      if (limityKlubowiczowData) {
        setIndywidualneLimity(limityKlubowiczowData);
      }

      let parsedRules = { ...bookingRules };
      if (rulesRes.data) {
        const rulesData = rulesRes.data;
        parsedRules = {
          cancel_deadline_minutes: rulesData.cancel_deadline_minutes ?? 90,
          booking_cutoff_minutes: rulesData.booking_cutoff_minutes ?? null,
          booking_window_days: rulesData.booking_window_days ?? 14,
          expired_pass_grace_days: rulesData.expired_pass_grace_days ?? 15,
          max_daily_bookings: rulesData.max_daily_bookings ?? null,
          max_daily_same_type_bookings: 1,
          min_participants: rulesData.min_participants ?? null,
          auto_cancel_deadline_minutes: rulesData.auto_cancel_deadline_minutes ?? null,
          cancel_deadline_per_class: rulesData.cancel_deadline_per_class || {},
          booking_cutoff_per_class: rulesData.booking_cutoff_per_class || {},
          booking_window_per_pass: rulesData.booking_window_per_pass || {},
          expired_pass_grace_per_pass: rulesData.expired_pass_grace_per_pass || {},
          min_participants_per_class: rulesData.min_participants_per_class || {},
          auto_cancel_deadline_per_class: rulesData.auto_cancel_deadline_per_class || {},
        };
        setBookingRules(parsedRules);
        setDlugoscBlokady(String(rulesData.absence_ban_days || 3));
      }

      const userEmail = sessionRes.data?.session?.user?.email;
      if (trenerzyData) setZespolTrenerzy(trenerzyData);
      
      let determinedRole: 'admin' | 'trener' | 'klubowicz' = 'klubowicz';
      if (userEmail === 'maciejklaput@gmail.com') {
        determinedRole = 'admin';
        setAppRole('admin');
      } else {
        const trenerObj = trenerzyData?.find((t: any) => t.email === userEmail);
        if (trenerObj) {
          determinedRole = 'trener';
          setAppRole('trener');
          setCurrentTrenerProfile(trenerObj);
        } else {
          determinedRole = 'klubowicz';
          setAppRole('klubowicz');
        }
      }

      // POBIERANIE TRANSAKCJI: Dla Administratora pobieramy dokładnie 1000 ostatnich operacji (szybkie ładowanie strony głównej)
      let tData: any[] = [];
      if (determinedRole === 'admin') {
        const { data: recentTxData, error: recentTxError } = await supabase
          .from('transakcje')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(1000);

        if (recentTxError) {
          console.error('Błąd pobierania ostatnich 1000 operacji:', recentTxError);
        }
        tData = recentTxData || [];
        setWszystkieTransakcje(tData);
      } else {
        setWszystkieTransakcje([]);
      }

      let ustrukturyzowaneKarnetyDef: any[] = [];
      if (karnetyDefData) {
        ustrukturyzowaneKarnetyDef = karnetyDefData.map((k: any) => {
          let meta: Record<string, any> = {};
          try { meta = JSON.parse(k.inne_ustawienia || '{}'); } catch(e) {}
          const allowedClassesFromDef =
            (Array.isArray(k.dostep_zajecia) && k.dostep_zajecia.length > 0 ? k.dostep_zajecia : null) ||
            meta.zaznaczoneZajecia ||
            meta.wybraneZajecia ||
            [];
          return {
            ...k,
            cena: k.cena_brutto || k.cena || '0.00',
            ilosc_wejsc: k.ilosc_wejsc || meta.ilosc_wejsc || meta.iloscTreningow || null,
            zaznaczoneZajecia: allowedClassesFromDef,
            dostep_do_zajec: k.dostep_do_zajec || 'wszystkich zajęć',
            isContract12M: k.typ_karnetu === 'Umowa 12 miesięcy' || meta.isContract12M === true
          };
        });
        setDostepneKarnety(ustrukturyzowaneKarnetyDef);
      }

      const clientsByIdMap = new Map<number, any>();
      let matchedCurrentClient: any = null;
      if (klienciData) {
        const todayDateOnly = new Date().toISOString().split('T')[0];
        const yesterdayDate = new Date();
        yesterdayDate.setDate(yesterdayDate.getDate() - 1);
        const yesterdayStr = yesterdayDate.toISOString().split('T')[0];

        const nowBeginning = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
        const clientFutureBookingsMap = new Map<number, number>();
        const clientFutureDatesMap = new Map<number, string[]>();

        if (zapisyData && zapisyData.length > 0) {
          zapisyData.forEach((s: any) => {
            if (!s.klient_id) return;
            const classDate = parseDateFromClassKey(s.class_key);
            const classDateIso = `${classDate.getFullYear()}-${String(classDate.getMonth() + 1).padStart(2, '0')}-${String(classDate.getDate()).padStart(2, '0')}`;
            
            if (classDate >= nowBeginning) {
              const kId = Number(s.klient_id);
              const prevCount = clientFutureBookingsMap.get(kId) || 0;
              clientFutureBookingsMap.set(kId, prevCount + 1);

              const prevDates = clientFutureDatesMap.get(kId) || [];
              prevDates.push(classDateIso);
              clientFutureDatesMap.set(kId, prevDates);
            }
          });
        }

        const enriched = await Promise.all(klienciData.map(async (c: any) => {
          let parsedKarnety = [];
          if (Array.isArray(c.karnetyKlubowicza)) {
            parsedKarnety = c.karnetyKlubowicza;
          } else if (typeof c.karnetyKlubowicza === 'string') {
            try { parsedKarnety = JSON.parse(c.karnetyKlubowicza); } catch(e) {}
          }

          const futureDates = clientFutureDatesMap.get(Number(c.id)) || [];
          const hasFutureBookings = futureDates.length > 0;

          const currentWalletNum = parseFloat(String(c.Portfel ?? c.portfel ?? c.wallet ?? '0').replace(/[^0-9.-]+/g, '')) || 0;
          const continuityBroken = c.hasLostContinuity === true || c.hasLostContinuity === 'true';

          let continuityNotice = c.continuityBreakNotice || c.continuity_break_notice || null;
          if (typeof continuityNotice === 'string') {
            try { continuityNotice = JSON.parse(continuityNotice); } catch(e) {}
          }
          if (continuityNotice?.expiresAt && continuityNotice.expiresAt < todayDateOnly) {
            continuityNotice = null;
          }

          parsedKarnety = parsedKarnety.map((k: any) => {
            const pasujacyDef = ustrukturyzowaneKarnetyDef.find(dk => (dk.nazwa || '').trim().toLowerCase() === (k.nazwa || '').trim().toLowerCase());
            const isContract = isContractPass(k) || (pasujacyDef && isContractPass(pasujacyDef));
            const isTime = isTimePass(k) || (pasujacyDef && isTimePass(pasujacyDef));
            const isQuantity = isQuantityPass(k) || (pasujacyDef && isQuantityPass(pasujacyDef));

            const extractedStart = getPassStartDate(k);
            if (extractedStart && !k.waznyOd) {
              k.waznyOd = extractedStart;
            }

            if (isContract) {
              k.isContract12M = true;
              k.pozostaloWejsc = null;
              k.poczatkoweWejsc = null;
            } else if (isTime) {
              k.pozostaloWejsc = null;
              k.poczatkoweWejsc = null;
            } else if (k.pozostaloWejsc === undefined || k.pozostaloWejsc === null) {
              if (pasujacyDef && pasujacyDef.ilosc_wejsc !== null) {
                const valWejsc = parseInt(pasujacyDef.ilosc_wejsc, 10);
                k.pozostaloWejsc = isNaN(valWejsc) ? null : valWejsc;
                k.poczatkoweWejsc = isNaN(valWejsc) ? null : valWejsc;
              }
            }

            // Koniec zawieszenia po terminie robi serwer (karnet_zawieszenia_zakoncz, co godzinę – etap 3f), bez drugiego
            // wydłużenia ważności i bez drugiego wpisu w historii (dni doliczono już przy zawieszeniu).

            // Automatyczna aktualizacja etykiety karnetu oczekującego po wejściu w okres ważności
            const effectiveStart = getPassStartDate(k);
            if (k.statusTekst?.includes('Oczekujący') && effectiveStart && effectiveStart <= todayDateOnly) {
              k.statusTekst = `Ważny do: ${k.waznyDo}`;
            }

            const isExpiredDate = k.waznyDo && k.waznyDo < todayDateOnly;
            if (!isContract && isExpiredDate && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined && k.pozostaloWejsc > 0) {
              k.pozostaloWejsc = 0;
              k.statusTekst = 'Karnet wygasł (wejścia wyzerowane)';
            }

            if (isQuantity && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined && k.pozostaloWejsc <= 0) {
              const passPriceNum = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
              const isLowPrice = passPriceNum <= 150;

              if (isLowPrice) {
                const labelWejsc = (k.poczatkoweWejsc === 1 || (k.nazwa || '').toLowerCase().includes('1 wejście') || (k.nazwa || '').toLowerCase().includes('pojedyncz'))
                  ? 'Wykorzystano wejście'
                  : 'Wykorzystano wejścia';

                if (k.zeroEntriesGraceUntil !== null || k.statusTekst !== labelWejsc) {
                  k.zeroEntriesGraceUntil = null;
                  k.statusTekst = labelWejsc;
                }
              } else if (hasFutureBookings) {
                if (k.zeroEntriesGraceUntil !== null) {
                  k.zeroEntriesGraceUntil = null;
                }
                k.statusTekst = `Zarezerwowano wejścia (wygasa ${k.waznyDo})`;
              } else {
                const tomorrowDate = new Date();
                tomorrowDate.setDate(tomorrowDate.getDate() + 1);
                const tomorrowStr = tomorrowDate.toISOString().split('T')[0];

                if (!k.zeroEntriesGraceUntil) {
                  k.zeroEntriesGraceUntil = tomorrowStr;
                  if (!k.waznyDo || k.waznyDo < tomorrowStr) {
                    k.waznyDo = tomorrowStr;
                  }
                  k.statusTekst = `Wykorzystano wejścia (wygasa ${tomorrowStr} bufor ciągłości)`;
                }
              }
            }

            // Aktualna definicja z cennika ma zawsze pierwszeństwo nad starą kopią w profilu klienta
            if (pasujacyDef) {
              k.dostepDo = pasujacyDef.dostep_do_zajec || 'wszystkich zajęć';
              k.zaznaczoneZajecia = pasujacyDef.zaznaczoneZajecia || [];
            } else {
              k.dostepDo = k.dostepDo || k.dostep_do_zajec || 'wszystkich zajęć';
              k.zaznaczoneZajecia = k.zaznaczoneZajecia || k.wybraneZajecia || [];
            }

            return k;
          });

          const waitingPassIndex = parsedKarnety.findIndex((k: any, idx: number) =>
            idx > 0 && (k.statusTekst?.includes('Oczekujący') || (k.waznyDo && k.waznyDo >= todayDateOnly))
          );

          let primaryPass = parsedKarnety[0];
          if (primaryPass && !isContractPass(primaryPass)) {
            const defPrimary = ustrukturyzowaneKarnetyDef.find(dk => (dk.nazwa || '').trim().toLowerCase() === (primaryPass.nazwa || '').trim().toLowerCase());
            const isTimeBased = defPrimary?.typ_karnetu === 'Na czas' || isTimePass(primaryPass);

            const isPrimaryFinished = (primaryPass.waznyDo && primaryPass.waznyDo < todayDateOnly) ||
                                       (isTimeBased && primaryPass.pozostaloWejsc !== null && primaryPass.pozostaloWejsc <= 0);

            if (isPrimaryFinished && waitingPassIndex !== -1) {
              const nextPass = parsedKarnety[waitingPassIndex];
              const defNext = ustrukturyzowaneKarnetyDef.find(dk => (dk.nazwa || '').trim().toLowerCase() === (nextPass.nazwa || '').trim().toLowerCase());
              
              let dniWaznosciNext = 30;
              if (defNext && defNext.dlugosc) {
                const dlugoscStr = defNext.dlugosc.toLowerCase();
                if (dlugoscStr.includes('3 miesiące')) dniWaznosciNext = 90;
                else if (dlugoscStr.includes('6 miesięcy')) dniWaznosciNext = 180;
                else if (dlugoscStr.includes('1 rok')) dniWaznosciNext = 365;
                else if (dlugoscStr.includes('14 dni')) dniWaznosciNext = 14;
                else if (dlugoscStr.includes('7 dni')) dniWaznosciNext = 7;
              }
              const nextExpDate = new Date();
              nextExpDate.setDate(nextExpDate.getDate() + dniWaznosciNext);
              const nextNewExpiry = nextExpDate.toISOString().split('T')[0];

              parsedKarnety = parsedKarnety.filter((_: any, idx: number) => idx !== 0);
              parsedKarnety[waitingPassIndex - 1] = {
                ...nextPass,
                waznyDo: nextNewExpiry,
                statusTekst: `Ważny do: ${nextNewExpiry}`
              };
              primaryPass = parsedKarnety[0];
            }
            // Automatyczne przedłużanie karnetu z obciążeniem portfela (gdy po końcu karnetu były zapisy w grafiku)
            // zostało usunięte – właściciel zrezygnował z tej zasady (etap 3h, 05.12.2026). Zapisy po końcu karnetu
            // obsługuje bufor karnetów na serwerze.
          }

          parsedKarnety = parsedKarnety.filter((k: any) => {
            if (isContractPass(k)) return true;
            if (k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined && hasFutureBookings) {
              return true;
            }

            const passPriceNum = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
            const isLowPriceExpired = k.pozostaloWejsc !== null && k.pozostaloWejsc <= 0 && passPriceNum <= 150 && k.waznyDo && k.waznyDo < todayDateOnly;
            const isZeroGraceExpired = k.pozostaloWejsc !== null && k.pozostaloWejsc <= 0 && k.zeroEntriesGraceUntil && k.zeroEntriesGraceUntil < todayDateOnly;

            if (isZeroGraceExpired || isLowPriceExpired) {
              return false;
            }

            if (k.waznyDo && k.waznyDo < yesterdayStr && !k.isContract12M) {
              return false;
            }
            return true;
          });

          // Zapis karnetów z przeglądarki usunięty (05.12.2026): baza zawsze go odrzucała (nieistniejąca kolumna
          // continuityBreakNotice), więc nic się nie zapisywało. Koniec karnetu, bufor i ciągłość liczy serwer
          // (karnety_bufor_przelicz), zawieszenia – karnet_zawieszenia_zakoncz. Strona tylko wyświetla stan.

          const powiazanyTrener = trenerzyData?.find((t: any) => t.email && t.email === (c['E-mail'] || c.email));
          const clientTransakcje = (determinedRole === 'admin' && tData) ? tData.filter((t: any) => t.klient_id === c.id) : [];

          const enrichedClientObj = {
            ...c,
            _rawKarnety: c.karnetyKlubowicza,
            id: c.id,
            firstName: c.Imię || c.firstName || '',
            lastName: c.Nazwisko || c.lastName || '',
            registered: c.Zarejestrowany || c.registered || '2026-08-07',
            status: c.status || 'Aktywny',
            expiresDate: c.expiresDate || (parsedKarnety.length > 0 ? parsedKarnety[0].waznyDo : ''),
            pass: c.pass || (parsedKarnety.length > 0 ? parsedKarnety[0].nazwa : 'Brak karnetu'),
            price: c.Cena || c.cena || c.price || '0.00 PLN',
            discount: c.discount || '',
            wallet: `${currentWalletNum.toFixed(2)} PLN`,
            avatarUrl: c.avatarUrl || c.avatar || null,
            gender: c.płeć || c.gender || '',
            phone: c['Numer tel.'] || c.telefon || c.phone || '',
            email: c['E-mail'] || c.email || '',
            birthDate: c.Urodziny || c.birthDate || '',
            blokadaDo: c.blokadaDo || c.blokada_do || (parsedKarnety[0]?.blokadaDo) || null,
            powodBlokady: c.powodBlokady || c.powod_blokady || (parsedKarnety[0]?.powodBlokady) || null,
            umowa_oplacona_do: c.umowa_oplacona_do || null,
            hasLostContinuity: continuityBroken,
            continuityBreakNotice: continuityNotice,
            karnetyKlubowicza: parsedKarnety,
            dostepy_dodatkowe: Array.isArray(c.dostepy_dodatkowe) ? c.dostepy_dodatkowe : [],
            walletHistory: c.walletHistory || [],
            transakcje: clientTransakcje,
            isTrainer: !!powiazanyTrener,
            zapisyNadchodzace: c.zapisyNadchodzace || [],
            zapisyPrzeszle: c.zapisyPrzeszle || [],
            zapisyWypisy: c.zapisyWypisy || []
          };

          clientsByIdMap.set(Number(c.id), enrichedClientObj);
          return enrichedClientObj;
        }));

        setKlienciList(enriched);
        
        if (userEmail) {
          matchedCurrentClient = enriched.find((c: any) => c.email === userEmail);
          if (matchedCurrentClient) {
            setCurrentUser(matchedCurrentClient);
            subscribeToPushNotifications(matchedCurrentClient.id);
          }
        }
        if (profileClient) {
          const currentActive = enriched.find((c: any) => c.id === profileClient.id);
          if (currentActive) {
            const profileTx = await fetchAllFromSupabase(
              'transakcje',
              'created_at',
              false,
              50,
              '*',
              (q: any) => q.eq('klient_id', currentActive.id)
            );
            setProfileClient({ ...currentActive, transakcje: profileTx || currentActive.transakcje || [] });
          }
        }
      }

      // FILTROWANIE I SORTOWANIE WYDARZEŃ ODLICZAJĄCYCH (NAJBLIŻSZE NA GÓRZE)
      if (!countdownRes.error && countdownRes.data) {
        const activeClientId = matchedCurrentClient?.id || null;
        const activeEmail = (userEmail || '').toLowerCase().trim();
        const visibleCountdowns = countdownRes.data
          .filter((ev: any) => {
            if (!ev.data_wydarzenia || ev.data_wydarzenia < todayIsoInit) return false;
            if (ev.is_global) return true;
            if (activeClientId && ev.klient_id && String(ev.klient_id) === String(activeClientId)) return true;
            if (activeEmail && ev.created_by_email && ev.created_by_email.toLowerCase().trim() === activeEmail) return true;
            return false;
          })
          .sort((a: any, b: any) => {
            const cmp = String(a.data_wydarzenia).localeCompare(String(b.data_wydarzenia));
            if (cmp !== 0) return cmp;
            return String(a.created_at || '').localeCompare(String(b.created_at || ''));
          });
        setCountdownEvents(visibleCountdowns);
      }

      if (ogloszeniaData) {
        const activeUserId = matchedCurrentClient ? String(matchedCurrentClient.id) : null;
        const activeUserEmail = (userEmail || '').toLowerCase().trim();
        const activeUserName = matchedCurrentClient 
          ? `${matchedCurrentClient.firstName || ''} ${matchedCurrentClient.lastName || ''}`.toLowerCase().trim() 
          : '';
        const userPasses = (matchedCurrentClient?.karnetyKlubowicza || []).map((k: any) => (k.nazwa || '').toLowerCase().trim());
        if (matchedCurrentClient?.pass) userPasses.push(matchedCurrentClient.pass.toLowerCase().trim());

        const parsedOgloszenia = ogloszeniaData
          .map((o: any) => {
            let tArray: string[] = ['Wszystkich'];
            if (Array.isArray(o.target_array)) {
              tArray = o.target_array;
            } else if (typeof o.target_array === 'string') {
              try { tArray = JSON.parse(o.target_array); } catch (e) { tArray = [o.target_array]; }
            } else if (o.targetArray) {
              tArray = Array.isArray(o.targetArray) ? o.targetArray : [o.targetArray];
            }

            return {
              id: o.id,
              dateFrom: o.date_from || o.dateFrom || '',
              dateTo: o.date_to || o.dateTo || '',
              target: o.target || 'Wszystkich',
              targetArray: tArray,
              targetUserId: o.target_user_id || o.user_id || o.klient_id || o.targetUserId || null,
              content: o.content || o.tresc || '',
              isVisible: o.is_visible !== undefined ? o.is_visible : (o.isVisible !== undefined ? o.isVisible : true),
              createdAt: o.created_at || o.createdAt || ''
            };
          })
          .filter((o: any) => {
            if (determinedRole === 'admin') return true;
            if (!o.isVisible) return false;

            const dzisStr = new Date().toISOString().split('T')[0];
            if (o.dateFrom && o.dateFrom > dzisStr) return false;
            if (o.dateTo && o.dateTo < dzisStr) return false;

            if (o.targetUserId && activeUserId && String(o.targetUserId) === activeUserId) return true;

            const mainTarget = (o.target || '').toLowerCase().trim();
            const targetsList = (o.targetArray || []).map((t: string) => String(t).toLowerCase().trim());
            const allTargets = [mainTarget, ...targetsList];

            if (allTargets.includes('wszystkich') || allTargets.includes('wszyscy')) return true;
            if (determinedRole === 'klubowicz' && (allTargets.includes('klubowicz') || allTargets.includes('klubowicze'))) return true;
            if (determinedRole === 'trener' && (allTargets.includes('trener') || allTargets.includes('trenerzy'))) return true;

            if (activeUserId && allTargets.some(t => t === activeUserId || t === `id:${activeUserId}` || t.includes(`id: ${activeUserId}`))) return true;
            if (activeUserEmail && allTargets.some(t => t === activeUserEmail)) return true;
            if (activeUserName && allTargets.some(t => t.includes(activeUserName) || activeUserName.includes(t))) return true;

            if (userPasses.some((p: any) => allTargets.includes(p))) return true;

            return false;
          });

        setOgloszeniaList(parsedOgloszenia);
      }

      let mappedSzablony: any[] = [];
      if (szablonyData) {
        mappedSzablony = szablonyData.map((s: any) => ({
          ...s,
          title: s.title || s.nazwa,
          start: s.start || s.start_time,
          end: s.end || s.end_time,
          limit: s.limit || s.limit_miejsc,
          trainer: s.trainer || s.prowadzacy,
          days: s.days || {},
          isOdwołane: false,
          isUsunięte: false
        }));
        setZapisaneZajecia(mappedSzablony);
      }

      let mappedJednorazowe: any[] = [];
      if (rawJednorazoweData && rawJednorazoweData.length > 0) {
        mappedJednorazowe = rawJednorazoweData.map((j: any) => ({
          ...j,
          rawDbId: j.id,
          id: `j_${j.id}`,
          title: j.title || j.nazwa,
          start: j.start_time || j.start,
          end: j.end_time || j.end,
          limit: j.limit_miejsc || j.limit,
          trainer: j.trainer || j.prowadzacy,
          displayDate: j.display_date,
          fullDateStr: j.full_date_str,
          isJednorazowe: true,
          isOdwołane: false,
          isUsunięte: false
        }));
      }
      setJednorazoweZajecia(mappedJednorazowe);

      // Odwołania „za mało chętnych”: klucz zajęć (każdy wariant daty) -> zapisanych i wymagane minimum
      const powodyOdwolan: { [key: string]: { zapisanych: number; minimum: number } } = {};
      if (Array.isArray(odwolaniaPowodyRes?.data)) {
        (odwolaniaPowodyRes.data as { k?: string; z?: number; m?: number }[]).forEach(p => {
          if (!p?.k || !p.k.includes('_')) return;
          const i = p.k.lastIndexOf('_');
          const info = { zapisanych: Number(p.z) || 0, minimum: Number(p.m) || 0 };
          getKeysVariants(p.k.substring(0, i), p.k.substring(i + 1)).forEach(vk => { powodyOdwolan[vk] = info; });
        });
      }

      const nadpisaniaMap: { [key: string]: any } = {};
      if (nadpisaniaData) {
        nadpisaniaData.forEach((n: any) => {
          const isExplicitlyRestored = manuallyRestoredKeysSet.has(n.class_key);
          const itemVal = { 
            start: n.start, 
            end: n.end, 
            trainer: n.trainer, 
            limit: n.limit, 
            isOdwołane: n.is_odwolane, 
            isUsunięte: n.is_usuniete,
            odwolanieZaMaloOsob: n.is_odwolane ? (powodyOdwolan[n.class_key] || null) : null,
            prevent_auto_cancel: isExplicitlyRestored,
            manual_restore: isExplicitlyRestored
          };
          nadpisaniaMap[n.class_key] = itemVal;
          if (n.class_key && n.class_key.includes('_')) {
            const lastUnderscore = n.class_key.lastIndexOf('_');
            const cId = n.class_key.substring(0, lastUnderscore);
            const dPart = n.class_key.substring(lastUnderscore + 1);
            const variants = getKeysVariants(cId, dPart);
            variants.forEach(vk => { nadpisaniaMap[vk] = itemVal; });
          }
        });
        setNadpisaneZajeciaDni(nadpisaniaMap);
      }

      const groupedZapisy: { [key: string]: any[] } = {};
      if (zapisyData) {
        const sortedZapisy = [...zapisyData].sort((a: any, b: any) => {
          if (a.created_at && b.created_at) return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
          if (a.id && b.id) return Number(a.id) - Number(b.id);
          return 0;
        });

        sortedZapisy.forEach((z: any) => {
          const matchedClientObj = clientsByIdMap.get(Number(z.klient_id));
          const entry = {
            ...z,
            zapis_id: z.id,
            id: z.klient_id,
            firstName: matchedClientObj?.firstName || '',
            lastName: matchedClientObj?.lastName || '',
            status: z.status || 'zapisany',
            waitlist_cutoff_minutes: z.waitlist_cutoff_minutes !== undefined && z.waitlist_cutoff_minutes !== null ? Number(z.waitlist_cutoff_minutes) : 30,
            obecny: z.obecny,
            nieobecny: z.nieobecny
          };

          if (!groupedZapisy[z.class_key]) groupedZapisy[z.class_key] = [];
          groupedZapisy[z.class_key].push(entry);

          if (z.class_key && z.class_key.includes('_')) {
            const lastUnderscore = z.class_key.lastIndexOf('_');
            const classId = z.class_key.substring(0, lastUnderscore);
            const datePart = z.class_key.substring(lastUnderscore + 1);
            const allVariants = getKeysVariants(classId, datePart);
            allVariants.forEach(vKey => {
              if (!groupedZapisy[vKey]) groupedZapisy[vKey] = [];
              if (!groupedZapisy[vKey].some((item: any) => item.id === z.klient_id)) {
                groupedZapisy[vKey].push(entry);
              }
            });
          }
        });
        setZapisyNaZajecia(groupedZapisy);
      }

      const currentMon = getMonday(selectedWeekDate);
      const activeDashboardDays = Array.from({ length: 5 }).map((_, index) => {
        const dayDate = new Date(currentMon);
        dayDate.setDate(currentMon.getDate() + index);
        const dayNames = ['PONIEDZIAŁEK', 'WTOREK', 'ŚRODA', 'CZWARTEK', 'PIĄTEK'];
        const keys = ['pon', 'wt', 'sr', 'czw', 'pt'];
        const dayStr = String(dayDate.getDate()).padStart(2, '0');
        const monthStr = String(dayDate.getMonth() + 1).padStart(2, '0');
        return { 
          day: dayNames[index], 
          key: keys[index], 
          date: `${dayStr}/${monthStr}`, 
          isoDate: `${dayDate.getFullYear()}-${monthStr}-${dayStr}`, 
          fullDate: dayDate 
        };
      });

      // Automaty grafiku: w trybie 'wykonanie' wykonuje je serwer (co 5 minut) – przeglądarka ich nie uruchamia
      const { data: trybAutomatow, error: trybAutomatowErr } = await supabase.rpc('automaty_tryb');
      trybAutomatowRef.current = !trybAutomatowErr && trybAutomatow === 'wykonanie' ? 'wykonanie' : 'obserwacja';

      if (trybAutomatowRef.current !== 'wykonanie') {
        await processWaitlistCutoffs(
          mappedSzablony,
          mappedJednorazowe,
          groupedZapisy,
          nadpisaniaMap,
          activeDashboardDays
        );

        await processWaitlistPromotions(
          mappedSzablony,
          mappedJednorazowe,
          groupedZapisy,
          nadpisaniaMap,
          activeDashboardDays,
          clientsByIdMap
        );

        await processAutoCancellations(
          mappedSzablony,
          mappedJednorazowe,
          groupedZapisy,
          nadpisaniaMap,
          parsedRules,
          activeDashboardDays,
          manuallyRestoredKeysSet
        );
      }

      await checkAndSendTrainerReminders(
        mappedSzablony,
        mappedJednorazowe,
        nadpisaniaMap,
        trenerzyData || [],
        klienciData || [],
        determinedRole,
        userEmail
      );

      if (rodzajeData) {
        const parsedRodzaje = rodzajeData.map((item: any) => {
          let parsedUstawienia: any = {};
          try {
            parsedUstawienia = typeof item.ustawienia === 'string' ? JSON.parse(item.ustawienia) : (item.ustawienia || {});
          } catch(e) {
            parsedUstawienia = {};
          }
          return {
            id: item.id,
            nazwa: item.nazwa || '',
            kolor: item.kolor || '#7bc043',
            ...parsedUstawienia
          };
        });
        setRodzajeZajec(parsedRodzaje);
      }
      
      if (rawWydarzeniaData && rawWydarzeniaData.length > 0) {
        setWydarzeniaKilkudniowe(rawWydarzeniaData.map((w: any) => ({ 
          id: w.id, 
          title: w.title, 
          dateFrom: w.date_from, 
          dateTo: w.date_to 
        })));
      } else {
        setWydarzeniaKilkudniowe([]);
      }

    } catch (err) {
      console.error("Błąd podczas ładowania danych Dashboardu:", err);
    } finally {
      isFetchingRef.current = false;
    }
  };

  useEffect(() => {
    loadData();

    let reloadTimeout: ReturnType<typeof setTimeout> | null = null;
    const scheduleReload = () => {
      if (reloadTimeout) clearTimeout(reloadTimeout);
      reloadTimeout = setTimeout(() => {
        loadData();
      }, 400);
    };

    const channel = supabase
      .channel('realtime-dashboard')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'zapisy_zajec' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'automatyczne_zapisy' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'klienci' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'nadpisania_zajec' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wydarzenia_kilkudniowe' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'indywidualne_limity_zapisow' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'odliczanie_wydarzen' }, scheduleReload)
      .subscribe();

    const reminderInterval = setInterval(() => {
      loadData();
    }, 60000);

    window.addEventListener('storage', scheduleReload);
    return () => {
      if (reloadTimeout) clearTimeout(reloadTimeout);
      clearInterval(reminderInterval);
      supabase.removeChannel(channel);
      window.removeEventListener('storage', scheduleReload);
    };
  }, [selectedWeekDate]);

  const openHistoryModal = async (item: any, displayDate: string) => {
    setHistoryModalClass({ ...item, displayDate });
    setModalHistoryData([]); 
    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const keys = getKeysVariants(item.id, displayDate, classYear);
    
    const { data } = await supabase
      .from('transakcje')
      .select('*')
      .in('class_key', keys)
      .order('created_at', { ascending: false });

    if (data) {
      setModalHistoryData(data);
    }
  };

  const handleSaveMultiDayEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!multiDayTitle.trim()) {
      showToast("Podaj nazwę wydarzenia!", 'warning');
      return;
    }

    const effectiveDateTo = eventModeType === 'jednodniowe' ? multiDayFrom : multiDayTo;

    const { data: noweWydarzenie, error } = await supabase.from('wydarzenia_kilkudniowe').insert([
      {
        title: multiDayTitle.toUpperCase(),
        date_from: multiDayFrom,
        date_to: effectiveDateTo
      }
    ]).select('id').maybeSingle();

    if (error) {
      console.error("Błąd dodawania wydarzenia:", error);
      showToast("Nie udało się zapisać wydarzenia: " + error.message, 'error');
      return;
    }

    // Serwer odwołuje wszystkie zajęcia w dniach wydarzenia (każdy tydzień, także weekend):
    // wypisuje zapisanych i rezerwowych, zwraca wejścia, zapisuje historię. Tu tylko powiadomienia.
    let wypisanych = 0;
    if (noweWydarzenie?.id) {
      const { data: wynik, error: bladOdwolania } = await supabase.rpc('wydarzenie_odwolaj_zajecia', { p_wydarzenie_id: noweWydarzenie.id });
      if (bladOdwolania) {
        console.error("Błąd odwoływania zajęć wydarzenia:", bladOdwolania);
        showToast("Wydarzenie zapisane, ale nie udało się wypisać uczestników: " + bladOdwolania.message, 'error');
      } else {
        const lista: { klient_id: number; tytul: string; data: string; start: string }[] = Array.isArray(wynik?.lista) ? wynik.lista : [];
        wypisanych = lista.length;
        const grupy = new Map<string, { tytul: string; data: string; start: string; ids: number[] }>();
        for (const w of lista) {
          const klucz = `${w.tytul}|${w.data}|${w.start}`;
          if (!grupy.has(klucz)) grupy.set(klucz, { tytul: w.tytul, data: w.data, start: w.start, ids: [] });
          grupy.get(klucz)!.ids.push(Number(w.klient_id));
        }
        for (const g of grupy.values()) {
          await sendPushNotification(g.ids, {
            title: `Odwołano zajęcia: ${g.tytul}`,
            body: `Zajęcia "${g.tytul}" w dniu ${g.data}${g.start ? ` o godz. ${g.start}` : ''} zostały odwołane z powodu wydarzenia "${multiDayTitle.toUpperCase()}". Szczegóły w historii konta.`,
            url: '/'
          });
        }
      }
    }

    setIsMultiDayModalOpen(false);
    setMultiDayTitle('OBÓZ W WAŁCZU');
    loadData();
    showToast(`Pomyślnie dodano wydarzenie "${multiDayTitle.toUpperCase()}"!${wypisanych > 0 ? ` Wypisano ${wypisanych} ${wypisanych === 1 ? 'zapis' : ([2, 3, 4].includes(wypisanych % 10) && ![12, 13, 14].includes(wypisanych % 100)) ? 'zapisy' : 'zapisów'} z zajęć w dniach wydarzenia.` : ''}`);
  };

  const handleDeleteMultiDayEvent = async (id: number) => {
    if (confirm("Czy na pewno chcesz usunąć to wydarzenie? Zajęcia zostaną przywrócone bez zapisanych użytkowników.")) {
      await supabase.from('wydarzenia_kilkudniowe').delete().eq('id', id);
      loadData();
      showToast("Wydarzenie zostało usunięte.");
    }
  };

  const handleSaveClassEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editClassModalData) return;

    const newStart = `${editStartHour.padStart(2, '0')}:${editStartMin.padStart(2, '0')}`;
    const newEnd = `${editEndHour.padStart(2, '0')}:${editEndMin.padStart(2, '0')}`;
    const newLimitNum = parseInt(editLimit, 10) || 12;

    const classKey = `${editClassModalData.id}_${editClassModalData.displayDate}`;
    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const allVariantKeys = getKeysVariants(editClassModalData.id, editClassModalData.displayDate, classYear);

    await supabase.from('nadpisania_zajec').delete().in('class_key', allVariantKeys);
    const rowsToInsert = allVariantKeys.map(vKey => ({
      class_key: vKey,
      start: newStart,
      end: newEnd,
      trainer: editTrainer,
      limit: newLimitNum,
      is_odwolane: editClassModalData.isOdwołane || false,
      is_usuniete: editClassModalData.isUsunięte || false
    }));
    await supabase.from('nadpisania_zajec').insert(rowsToInsert);

    const durationText = calculateDuration(newStart, newEnd);
    await supabase.from('transakcje').insert([{
      typ_operacji: 'edycja_zajec',
      class_key: classKey,
      opis: `Zmieniono dane zajęć: ${editClassModalData.title} (${editClassModalData.displayDate} ${newStart}-${newEnd}, ${durationText}). Limit: ${newLimitNum}, Trener: ${editTrainer}`
    }]);

    setEditClassModalData(null);
    loadData();
    showToast("Zajęcia w tym dniu zostały zaktualizowane!");
  };

  const handleSaveDuplicateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dupPlan) {
      showToast("Wybierz rodzaj zajęć / plan treningowy!", 'warning');
      return;
    }

    const startStr = `${dupStartHour.padStart(2, '0')}:${dupStartMin.padStart(2, '0')}`;
    const endStr = `${dupEndHour.padStart(2, '0')}:${dupEndMin.padStart(2, '0')}`;
    const limitNum = parseInt(dupLimit, 10) || 12;

    const [y, m, d] = dupDate.split('-');
    const displayDateStr = `${d}/${m}`;

    const { error } = await supabase.from('zajecia_jednorazowe').insert([
      {
        title: dupPlan,
        start_time: startStr,
        end_time: endStr,
        trainer: dupTrainer,
        limit_miejsc: limitNum,
        display_date: displayDateStr,
        full_date_str: dupDate
      }
    ]);

    if (error) {
      console.error("Błąd dodawania zajęć jednorazowych:", error);
      showToast("Nie udało się zapisać zajęć: " + error.message, 'error');
      return;
    }

    setDuplicateModalData(null);
    showToast(`Pomyślnie dodano zajęcia "${dupPlan}" na dzień ${dupDate}!`);
    loadData();
  };

  const handleToggleOdwolajZajecia = async (item: any, displayDate: string) => {
    const classKey = `${item.id}_${displayDate}`;
    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const allVariantKeys = getKeysVariants(item.id, displayDate, classYear);
    const nextOdwołaneState = !item.isOdwołane;

    setActiveMenuClassId(null);

    const { data: dbSignups } = await supabase
      .from('zapisy_zajec')
      .select('id, klient_id, status')
      .in('class_key', allVariantKeys);

    const zapisani = dbSignups || [];
    const participantIds: number[] = Array.from(new Set(zapisani.map((s: any) => Number(s.klient_id)).filter(Boolean)));

    await supabase.from('nadpisania_zajec').delete().in('class_key', allVariantKeys);

    if (nextOdwołaneState) {
      let d = 1, m = 1;
      if (displayDate.includes('/')) {
        [d, m] = displayDate.split('/').map(Number);
      } else if (displayDate.includes('-')) {
        const p = displayDate.split('-').map(Number);
        m = p[1]; d = p[2];
      }
      const dayDate = new Date(classYear, m - 1, d);
      const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
      const dayName = dayNames[dayDate.getDay()];
      const formattedDate = `${dayName}, ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${classYear}`;
      const durationText = calculateDuration(item.start, item.end);

      for (const u of zapisani) {
        const { data: clientData } = await supabase.from('klienci').select('*').eq('id', u.klient_id).maybeSingle();
        if (clientData) {
          let parsedKarnety = [];
          if (Array.isArray(clientData.karnetyKlubowicza)) parsedKarnety = clientData.karnetyKlubowicza;
          else if (typeof clientData.karnetyKlubowicza === 'string') {
            try { parsedKarnety = JSON.parse(clientData.karnetyKlubowicza); } catch(e) {}
          }

          const passIndex = parsedKarnety.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
          const bezWejscia = !!dostepObejmujeZajecia(clientData, item.title, `${classYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
          if (passIndex !== -1 && !bezWejscia) {
            const currentRemaining = parseInt(parsedKarnety[passIndex].pozostaloWejsc, 10) || 0;
            parsedKarnety[passIndex] = {
              ...parsedKarnety[passIndex],
              pozostaloWejsc: currentRemaining + 1,
              zeroEntriesGraceUntil: null
            };
            await supabase.from('klienci').update({ karnetyKlubowicza: parsedKarnety }).eq('id', u.klient_id);
          }

          await supabase.from('transakcje').insert([{
            klient_id: u.klient_id,
            typ_operacji: 'zajecia_wypis',
            class_key: classKey,
            opis: `Odwołano zajęcia: ${item.title} (${formattedDate} ${item.start}-${item.end || ''}, ${durationText}). Wypisano uczestnika (${u.status === 'krzesełko' ? '🪑 Lista rezerwowa' : '✅ Lista główna'})${bezWejscia ? ' bez zwrotu wejścia (dostęp dodatkowy).' : ' i zwrócono wejście.'}`
          }]);
        }
      }

      if (participantIds.length > 0) {
        await sendPushNotification(participantIds, {
          title: `Odwołano trening: ${item.title}`,
          body: `Trening "${item.title}" w dniu ${displayDate} o godz. ${item.start} został odwołany przez klub. Zwrócono wejście na karnet.`,
          url: '/'
        });
      }

      await supabase.from('zapisy_zajec').delete().in('class_key', allVariantKeys);

      const rowsToInsert = allVariantKeys.map(vKey => ({
        class_key: vKey,
        start: item.start || '08:00',
        end: item.end || '09:00',
        trainer: item.trainer || '',
        limit: item.limit || 12,
        is_odwolane: true,
        is_usuniete: item.isUsunięte || false
      }));
      await supabase.from('nadpisania_zajec').insert(rowsToInsert);
    } else {
      const rowsToInsert = allVariantKeys.map(vKey => ({
        class_key: vKey,
        start: item.start || '08:00',
        end: item.end || '09:00',
        trainer: item.trainer || '',
        limit: item.limit || 12,
        is_odwolane: false,
        is_usuniete: item.isUsunięte || false
      }));
      await supabase.from('nadpisania_zajec').insert(rowsToInsert);

      // Trwały zapis nadrzędnej decyzji Administratora o przywróceniu zajęć (blokuje ponowne auto-odwołanie tego terminu)
      await supabase.from('booking_logs').insert([{
        action_type: 'CLASS_MANUAL_RESTORED',
        status: 'SUCCESS',
        reason: `Administrator ręcznie przywrócił zajęcia ${item.title} (${classKey}) - blokada ponownego auto-odwołania.`,
        rule_applied: `auto_cancel_guard_${classKey}`,
        payload: { class_key: classKey, variant_keys: allVariantKeys }
      }]);
    }
    setNadpisaneZajeciaDni(prev => {
      const updated = { ...prev };
      allVariantKeys.forEach(k => {
        if (nextOdwołaneState) {
          updated[k] = { ...item, isOdwołane: true, isUsunięte: item.isUsunięte || false, prevent_auto_cancel: false };
        } else {
          updated[k] = { ...item, isOdwołane: false, isUsunięte: item.isUsunięte || false, prevent_auto_cancel: true, manual_restore: true };
        }
      });
      return updated;
    });

    await supabase.from('transakcje').insert([{
      typ_operacji: nextOdwołaneState ? 'odwolanie_zajec' : 'przywrocenie_zajec',
      class_key: classKey,
      opis: nextOdwołaneState 
        ? `Odwołano zajęcia: "${item.title}" (${displayDate} ${item.start}) z poziomu grafiku` 
        : `Przywrócono odwołane zajęcia: "${item.title}" (${displayDate} ${item.start}) - zabezpieczono przed automatycznym odwołaniem.`
    }]);

    await loadData();
    showToast(nextOdwołaneState ? "Zajęcia zostały odwołane." : "Zajęcia zostały pomyślnie przywrócone!");
  };

  const handleToggleUsunZajecia = async (item: any, displayDate: string) => {
    const classKey = `${item.id}_${displayDate}`;
    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const keysToDelete = getKeysVariants(item.id, displayDate, classYear);
    const nextUsunięteState = !item.isUsunięte;

    setActiveMenuClassId(null);

    if (nextUsunięteState) {
      const zapisani = zapisyNaZajecia[classKey] || [];
      const participantIds: number[] = [];

      for (const u of zapisani) {
        participantIds.push(u.id);
        const { data: clientData } = await supabase.from('klienci').select('*').eq('id', u.id).maybeSingle();
        if (clientData) {
          let parsedKarnety = [];
          if (Array.isArray(clientData.karnetyKlubowicza)) parsedKarnety = clientData.karnetyKlubowicza;
          else if (typeof clientData.karnetyKlubowicza === 'string') {
            try { parsedKarnety = JSON.parse(clientData.karnetyKlubowicza); } catch(e) {}
          }

          const passIndex = parsedKarnety.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
          const bezWejscia = !!dostepObejmujeZajecia(clientData, item.title, dataZKluczaZajec(classKey, classYear));
          if (passIndex !== -1 && !bezWejscia) {
            const currentRemaining = parseInt(parsedKarnety[passIndex].pozostaloWejsc, 10) || 0;
            parsedKarnety[passIndex] = {
              ...parsedKarnety[passIndex],
              pozostaloWejsc: currentRemaining + 1,
              zeroEntriesGraceUntil: null
            };
            await supabase.from('klienci').update({ karnetyKlubowicza: parsedKarnety }).eq('id', u.id);
          }

          await supabase.from('transakcje').insert([{
            klient_id: u.id,
            typ_operacji: 'zajecia_wypis',
            class_key: classKey,
            opis: `Usunięto zajęcia: "${item.title}" (${displayDate} ${item.start}). Wypisano uczestnika (${u.status === 'krzesełko' ? 'lista rezerwowa' : 'lista główna'})${bezWejscia ? ' bez zwrotu wejścia (dostęp dodatkowy).' : ' i zwrócono wejście.'}`
          }]);
        }
      }

      if (participantIds.length > 0) {
        await sendPushNotification(participantIds, {
          title: `Usunięto trening: ${item.title}`,
          body: `Trening "${item.title}" w dniu ${displayDate} o godz. ${item.start} został usunięty z grafiku. Zwrócono wejście na karnet.`,
          url: '/'
        });
      }

      await supabase.from('zapisy_zajec').delete().in('class_key', keysToDelete);
    }

    if (item.isJednorazowe) {
      const rawDbId = item.rawDbId || (typeof item.id === 'string' && item.id.startsWith('j_') ? item.id.replace('j_', '') : item.id);
      await supabase.from('zajecia_jednorazowe').delete().eq('id', rawDbId);
      await supabase.from('nadpisania_zajec').delete().in('class_key', keysToDelete);
    } else {
      await supabase.from('nadpisania_zajec').delete().in('class_key', keysToDelete);

      if (nextUsunięteState) {
        const rowsToInsert = keysToDelete.map(vKey => ({
          class_key: vKey,
          start: item.start || '08:00',
          end: item.end || '09:00',
          trainer: item.trainer || '',
          limit: item.limit || 12,
          is_odwolane: item.isOdwołane || false,
          is_usuniete: true
        }));
        await supabase.from('nadpisania_zajec').insert(rowsToInsert);
      }
    }

    setNadpisaneZajeciaDni(prev => {
      const updated = { ...prev };
      keysToDelete.forEach(k => {
        if (nextUsunięteState && !item.isJednorazowe) {
          updated[k] = { ...item, isOdwołane: item.isOdwołane || false, isUsunięte: true };
        } else {
          delete updated[k];
        }
      });
      return updated;
    });

    await supabase.from('transakcje').insert([{
      typ_operacji: nextUsunięteState ? 'usuniecie_zajec' : 'przywrocenie_zajec',
      class_key: classKey,
      opis: nextUsunięteState ? `Usunięto zajęcia: "${item.title}" (${displayDate} ${item.start})` : `Przywrócono usunięte zajęcia: "${item.title}" (${displayDate} ${item.start})`
    }]);
    await loadData();
    showToast(nextUsunięteState ? "Zajęcia zostały usunięte." : "Zajęcia zostały pomyślnie przywrócone!");
  };

  // ZAPIS NOWEGO WYDARZENIA DO ZEGARA ODLICZAJĄCEGO (Z OCHRONĄ PRZED DUBLOWANIEM)
  const handleSaveCountdownEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingCountdownRef.current || isSavingCountdown) return;

    const cleanTitle = countdownTitleInput.trim();
    if (!cleanTitle) {
      showToast("Podaj nazwę wydarzenia!", 'warning');
      return;
    }
    if (!countdownDateInput) {
      showToast("Wybierz datę wydarzenia!", 'warning');
      return;
    }
    if (countdownDateInput < todayStr) {
      showToast("Data wydarzenia nie może być z przeszłości.", 'warning');
      return;
    }

    const isGlobalEvent = appRole === 'admin';

    // Sprawdzenie duplikatów o tej samej nazwie i dacie w tym samym zakresie (globalny vs prywatny)
    const alreadyExists = countdownEvents.some((ev: any) =>
      Boolean(ev.is_global) === isGlobalEvent &&
      String(ev.data_wydarzenia) === String(countdownDateInput) &&
      normalizeText(ev.tytul || '') === normalizeText(cleanTitle)
    );

    if (alreadyExists) {
      showToast("Takie wydarzenie w tym dniu jest już dodane do odliczania.", 'info');
      return;
    }

    isSavingCountdownRef.current = true;
    setIsSavingCountdown(true);

    try {
      const payload = {
        tytul: cleanTitle,
        data_wydarzenia: countdownDateInput,
        is_global: isGlobalEvent,
        klient_id: isGlobalEvent ? null : (currentUser?.id || null),
        created_by_email: currentUser?.email || (isGlobalEvent ? 'maciejklaput@gmail.com' : null)
      };

      const { error } = await supabase.from('odliczanie_wydarzen').insert([payload]);
      if (error) {
        console.error("Błąd zapisu odliczania:", error);
        showToast("Nie udało się zapisać wydarzenia: " + error.message, 'error');
        return;
      }

      setCountdownTitleInput('');
      setCountdownDateInput(todayStr);
      setIsCountdownModalOpen(false);
      await reloadCountdownsOnly();
      showToast(isGlobalEvent ? "Dodano globalne odliczanie dla wszystkich klubowiczów!" : "Dodano Twoje wydarzenie do odliczania!");
    } finally {
      isSavingCountdownRef.current = false;
      setIsSavingCountdown(false);
    }
  };

  // USUWANIE WYDARZENIA Z ZEGARA ODLICZAJĄCEGO
  const handleDeleteCountdownEvent = async (ev: any) => {
    if (!ev || !ev.id) return;
    if (ev.is_global && appRole !== 'admin') {
      showToast("Tylko administrator może usunąć wydarzenie klubowe.", 'error');
      return;
    }

    setCountdownEvents(prev => prev.filter(item => item.id !== ev.id));
    setConfirmDeleteCountdownId(null);

    const { error } = await supabase.from('odliczanie_wydarzen').delete().eq('id', ev.id);
    if (error) {
      console.error("Błąd usuwania odliczania:", error);
      await reloadCountdownsOnly();
      showToast("Nie udało się usunąć wydarzenia.", 'error');
      return;
    }

    showToast("Usunięto wydarzenie z odliczania.");
  };

  const updateSupabaseClient = async (updatedClient: any, payload: any) => {
    const safePayload = { ...payload };
    if (safePayload.karnetyKlubowicza !== undefined) {
      const isTextColumn = klienciList.some(c => typeof c._rawKarnety === 'string');
      if (isTextColumn || (typeof updatedClient._rawKarnety !== 'object' && !Array.isArray(updatedClient._rawKarnety))) {
        if (typeof safePayload.karnetyKlubowicza !== 'string') {
          safePayload.karnetyKlubowicza = JSON.stringify(safePayload.karnetyKlubowicza);
        }
      }
    }
    const { error } = await supabase.from('klienci').update(safePayload).eq('id', updatedClient.id);
    if (error) {
      console.error("Błąd zapisu do bazy Supabase:", error);
      return false;
    }
    setKlienciList(prev => prev.map(c => c.id === updatedClient.id ? updatedClient : c));
    if (profileClient && profileClient.id === updatedClient.id) {
      setProfileClient(updatedClient);
    }
    if (currentUser && currentUser.id === updatedClient.id) {
      setCurrentUser(updatedClient);
    }
    loadData();
    return true;
  };

  const handleAutoWypiszPoZablokowaniu = async (klientId: number, targetClientObj: any, powodBlokadyText: string, excludeClassKey?: string) => {
    const now = new Date();
    let cancelledCount = 0;
    let doZwrotu = 0; // wypisania z zajęć spoza dostępów dodatkowych
    const { data: userSignups } = await supabase
      .from('zapisy_zajec')
      .select('*')
      .eq('klient_id', klientId);

    if (userSignups && userSignups.length > 0) {
      for (const signup of userSignups) {
        if (excludeClassKey && signup.class_key === excludeClassKey) {
          continue;
        }
        const lastUnderscore = (signup.class_key || '').lastIndexOf('_');
        const classId = lastUnderscore !== -1 ? signup.class_key.substring(0, lastUnderscore) : signup.class_key;
        const dateStr = lastUnderscore !== -1 ? signup.class_key.substring(lastUnderscore + 1) : '';

        if (dateStr) {
          const classDetails = findClassDetails(classId, dateStr);
          if (classDetails) {
            const [sh = '00', sm = '00'] = (classDetails.start || '00:00').split(':');
            const classStartDateTime = new Date(
              classDetails.targetDayDate.getFullYear(),
              classDetails.targetDayDate.getMonth(),
              classDetails.targetDayDate.getDate(),
              parseInt(sh),
              parseInt(sm),
              0
            );
            
            if (classStartDateTime > now) {
              const keysToDelete = getKeysVariants(classId, dateStr, classDetails.targetDayDate.getFullYear());
              const classKey = `${classId}_${dateStr}`;
              const aktualni = zapisyNaZajecia[classKey] || [];

              await supabase
                .from('zapisy_zajec')
                .delete()
                .in('class_key', keysToDelete)
                .eq('klient_id', Number(klientId));
              cancelledCount++;
              if (!dostepObejmujeZajecia(targetClientObj, classDetails.title, classDetails.isoDateStr)) doZwrotu++;

              await promoteWaitlistMember(classDetails, dateStr, aktualni, klientId);
            }
          }
        }
      }
    }
    if (cancelledCount > 0 && targetClientObj) {
      let updatedKarnety = [...(targetClientObj.karnetyKlubowicza || [])];
      const passIndex = updatedKarnety.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
      
      if (passIndex !== -1 && doZwrotu > 0) {
        const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10) || 0;
        updatedKarnety[passIndex] = {
          ...updatedKarnety[passIndex],
          pozostaloWejsc: currentRemaining + 1,
          zeroEntriesGraceUntil: null
        };
        await supabase.from('klienci').update({ karnetyKlubowicza: updatedKarnety }).eq('id', klientId);
      }

      await supabase.from('transakcje').insert([{
        klient_id: klientId,
        typ_operacji: 'zajecia_wypis',
        opis: `Automatycznie wypisano z ${cancelledCount} przyszłych zajęć z powodu blokady konta (${powodBlokadyText}). Zwrócono ${doZwrotu} wejść.`
      }]);
    }
  };

  const handleAutoWypiszPoZawieszeniu = async (klientId: number, zawieszonyOd: string, zawieszonyDo: string, nazwaKarnetu: string) => {
    const now = new Date();
    const todayBeginning = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    
    let cancelledCount = 0;
    let doZwrotu = 0; // wypisania z zajęć spoza dostępów dodatkowych
    const { data: klientDostepy } = await supabase.from('klienci').select('dostepy_dodatkowe').eq('id', klientId).maybeSingle();
    const { data: userSignups } = await supabase
      .from('zapisy_zajec')
      .select('*')
      .eq('klient_id', klientId);

    if (userSignups && userSignups.length > 0) {
      for (const signup of userSignups) {
        const lastUnderscore = (signup.class_key || '').lastIndexOf('_');
        const classId = lastUnderscore !== -1 ? signup.class_key.substring(0, lastUnderscore) : signup.class_key;
        const dateStr = lastUnderscore !== -1 ? signup.class_key.substring(lastUnderscore + 1) : '';

        if (dateStr) {
          const classDetails = findClassDetails(classId, dateStr);
          if (classDetails) {
            const classDateStr = classDetails.isoDateStr;
            const classDate = new Date(classDetails.targetDayDate.getFullYear(), classDetails.targetDayDate.getMonth(), classDetails.targetDayDate.getDate(), 23, 59, 59);
            
            const isAfterStart = classDateStr >= zawieszonyOd;
            const isBeforeEnd = !zawieszonyDo || classDateStr <= zawieszonyDo;

            if (isAfterStart && isBeforeEnd && classDate >= todayBeginning) {
              const keysToDelete = getKeysVariants(classId, dateStr, classDetails.targetDayDate.getFullYear());
              const classKey = `${classId}_${dateStr}`;
              const aktualni = zapisyNaZajecia[classKey] || [];

              await supabase
                .from('zapisy_zajec')
                .delete()
                .in('class_key', keysToDelete)
                .eq('klient_id', Number(klientId));
              cancelledCount++;
              if (!dostepObejmujeZajecia(klientDostepy, classDetails.title, classDetails.isoDateStr)) doZwrotu++;

              await promoteWaitlistMember(classDetails, dateStr, aktualni, klientId);
            }
          }
        }
      }
    }

    if (cancelledCount > 0) {
      const { data: klientData } = await supabase.from('klienci').select('karnetyKlubowicza').eq('id', klientId).single();
      if (klientData) {
        let updatedKarnety = klientData.karnetyKlubowicza;
        if (typeof updatedKarnety === 'string') {
          try { updatedKarnety = JSON.parse(updatedKarnety); } catch(e) { updatedKarnety = []; }
        }
        if (!Array.isArray(updatedKarnety)) updatedKarnety = [];

        const passIndex = updatedKarnety.findIndex((k: any) => k.nazwa === nazwaKarnetu && isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
        
        if (passIndex !== -1 && doZwrotu > 0) {
          const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10) || 0;
          updatedKarnety[passIndex] = {
            ...updatedKarnety[passIndex],
            pozostaloWejsc: currentRemaining + doZwrotu,
            zeroEntriesGraceUntil: null
          };
          await supabase.from('klienci').update({ karnetyKlubowicza: updatedKarnety }).eq('id', klientId);
        }
      }

      await supabase.from('transakcje').insert([{
        klient_id: klientId,
        typ_operacji: 'zajecia_wypis',
        opis: `Automatycznie wypisano z ${cancelledCount} przyszłych zajęć z powodu zawieszenia karnetu. Zwrócono ${doZwrotu} wejść.`
      }]);
    }
  };

  const handleConfirmExtendPass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileClient || !extendPassTarget) return;
    
    const defKarnetu = dostepneKarnety.find(k => k.nazwa === extendSelectedNewPassName);
    const isContract = isContractPass(extendPassTarget) || isContractPass(defKarnetu);
    const targetDateStr = isContract ? getContractEndOfMonthDate(extendPassTarget.waznyDo) : extendNewDate;

    if (!confirm(`Czy na pewno chcesz przedłużyć ten karnet do dnia ${targetDateStr}?`)) return;
    
    let bazowaCenaNum = defKarnetu ? parseFloat(defKarnetu.cena) : parseFloat(extendPassTarget.cena.replace(/[^0-9.]/g, '')) || 0;
    const allowedClasses = defKarnetu?.zaznaczoneZajecia || [];
    const dostepDo = defKarnetu?.dostep_do_zajec || 'wszystkich zajęć';
    
    const effectiveDiscount = getEffectiveDiscount(profileClient, isContract, bazowaCenaNum);
    const finalPriceNum = (effectiveDiscount.percent > 0 && !isContract && bazowaCenaNum > 150)
      ? bazowaCenaNum * (1 - effectiveDiscount.percent / 100) 
      : bazowaCenaNum;
    const nowaCena = `${finalPriceNum.toFixed(2)} PLN`;

    let updatedRata = extendPassTarget.rata;
    if (isContract) {
      const currentRataMatch = (extendPassTarget.rata || '0 / 12').match(/(\d+)\s*\/\s*(\d+)/);
      const currentRataNum = currentRataMatch ? parseInt(currentRataMatch[1], 10) : 0;
      const totalRat = currentRataMatch ? parseInt(currentRataMatch[2], 10) : 12;
      updatedRata = `${Math.min(totalRat, currentRataNum + 1)} / ${totalRat}`;
    }

    const uaktualnioneKarnety = (profileClient.karnetyKlubowicza || []).map((k: any) => {
      if (k.id === extendPassTarget.id) {
        return { 
          ...k, 
          nazwa: extendSelectedNewPassName || k.nazwa, 
          waznyDo: targetDateStr, 
          cena: nowaCena, 
          rata: isContract ? updatedRata : k.rata,
          zaznaczoneZajecia: extendSelectedNewPassName ? allowedClasses : k.zaznaczoneZajecia,
          dostepDo: extendSelectedNewPassName ? dostepDo : k.dostepDo,
          znizkaProcentowa: (isContract || bazowaCenaNum <= 150) ? '' : effectiveDiscount.label,
          statusTekst: isContract ? `Umowa 12M (Rata ${updatedRata || '0/12'} • Ważny do: ${targetDateStr})` : `Ważny do: ${targetDateStr}`,
          zeroEntriesGraceUntil: null,
          blokadaDo: isContract ? null : k.blokadaDo,
          powodBlokady: isContract ? null : k.powodBlokady
        };
      }
      return k;
    });

    const updatedClient = { 
      ...profileClient, 
      karnetyKlubowicza: uaktualnioneKarnety, 
      pass: uaktualnioneKarnety.map((k: any) => k.nazwa).join(', '), 
      price: nowaCena, 
      expiresDate: targetDateStr,
      ...(isContract ? { umowa_oplacona_do: targetDateStr, blokadaDo: null, powodBlokady: null } : {})
    };

    const dbPayload: any = { karnetyKlubowicza: uaktualnioneKarnety, expiresDate: targetDateStr };
    if (isContract) {
      dbPayload.umowa_oplacona_do = targetDateStr;
      dbPayload.blokadaDo = null;
      dbPayload.powodBlokady = null;
    }
    if (profileClient.Cena !== undefined) dbPayload.Cena = nowaCena;
    else if (profileClient.cena !== undefined) dbPayload.cena = nowaCena;

    const success = await updateSupabaseClient(updatedClient, dbPayload);
    if (success) { 
      showToast(`Karnet przedłużony do ${targetDateStr}! Cena: ${nowaCena}`); 
      setIsExtendPassModalOpen(false); 
    }
  };

  const handleBuyPassSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !selectedBuyPass) return;
    if (!confirm(`Czy na pewno chcesz kupić karnet: ${selectedBuyPass}?`)) return;
    
    const defKarnetu = dostepneKarnety.find(k => k.nazwa === selectedBuyPass);
    const isContract = isContractPass(defKarnetu) || isContractPass({ nazwa: selectedBuyPass });

    let dniWażności = 30;
    if (defKarnetu && defKarnetu.dlugosc) {
      const dlugoscStr = defKarnetu.dlugosc.toLowerCase();
      if (dlugoscStr.includes('1 miesiąc') || dlugoscStr.includes('miesiąc')) dniWażności = 30;
      else if (dlugoscStr.includes('3 miesiące')) dniWażności = 90;
      else if (dlugoscStr.includes('6 miesięcy')) dniWażności = 180;
      else if (dlugoscStr.includes('1 rok')) dniWażności = 365;
      else if (dlugoscStr.includes('14 dni')) dniWażności = 14;
      else if (dlugoscStr.includes('7 dni')) dniWażności = 7;
    }

    let karnetyList = Array.isArray(currentUser.karnetyKlubowicza) ? [...currentUser.karnetyKlubowicza] : [];
    const basePriceNum = defKarnetu ? parseFloat(defKarnetu.cena) : 0;
    
    const effectiveDiscount = getEffectiveDiscount(currentUser, isContract, basePriceNum);
    const cenaWartosc = (effectiveDiscount.percent > 0 && !isContract && basePriceNum > 150) 
      ? basePriceNum * (1 - effectiveDiscount.percent / 100) 
      : basePriceNum;
    const cenaStr = `${cenaWartosc.toFixed(2)} PLN`;

    const allowedClasses = defKarnetu?.zaznaczoneZajecia || [];
    const dostepDo = defKarnetu?.dostep_do_zajec || 'wszystkich zajęć';
    
    const isTimePassBuy = isTimePass(defKarnetu) || isTimePass({ nazwa: selectedBuyPass });
    const isQuantityPassBuy = isQuantityPass(defKarnetu) || isQuantityPass({ nazwa: selectedBuyPass });
    const limitWejscBaza = (!isTimePassBuy && defKarnetu) ? (defKarnetu.ilosc_wejsc || null) : null;
    const parsedLimitWejsc = limitWejscBaza !== null ? parseInt(limitWejscBaza, 10) : 10;

    let updatedKarnety = [];
    let nowaDataWygasnieciaStr = '';

    if (isContract) {
      nowaDataWygasnieciaStr = getContractEndOfMonthDate(todayStr);
      const nowyKarnetObj = {
        id: Date.now(), 
        nazwa: selectedBuyPass, 
        waznyDo: nowaDataWygasnieciaStr, 
        pozostaloWejsc: null, 
        poczatkoweWejsc: null, 
        cena: cenaStr, 
        zaznaczoneZajecia: allowedClasses,
        dostepDo: dostepDo,
        znizkaProcentowa: '', 
        rata: '0 / 12', 
        statusTekst: `Umowa 12M (Rata 0 / 12 • Ważny do: ${nowaDataWygasnieciaStr})`, 
        isContract12M: true,
        contractSuspensionDaysLeft: 30,
        blokadaDo: null, 
        powodBlokady: null, 
        zawieszonyOd: null, 
        zawieszonyDo: null, 
        historiaZawieszen: []
      };
      updatedKarnety = [...karnetyList, nowyKarnetObj];
    } else if (isQuantityPassBuy) {
      const existingQuantityPass = karnetyList.find(k => isQuantityPass(k));
      let leftover = 0;
      if (existingQuantityPass) {
        leftover = Math.max(0, existingQuantityPass.pozostaloWejsc || 0);
        karnetyList = karnetyList.filter(k => k.id !== existingQuantityPass.id);
      }

      const totalPool = parsedLimitWejsc + leftover;
      const dataWygasniecia = new Date();
      dataWygasniecia.setDate(dataWygasniecia.getDate() + dniWażności);
      nowaDataWygasnieciaStr = dataWygasniecia.toISOString().split('T')[0];

      const nowyKarnetObj = {
        id: Date.now(), 
        nazwa: selectedBuyPass, 
        waznyDo: nowaDataWygasnieciaStr, 
        pozostaloWejsc: totalPool, 
        poczatkoweWejsc: parsedLimitWejsc, 
        transferredEntries: leftover,
        cena: cenaStr, 
        zaznaczoneZajecia: allowedClasses,
        dostepDo: dostepDo,
        znizkaProcentowa: (basePriceNum <= 150) ? '' : effectiveDiscount.label, 
        rata: '1 / 1', 
        statusTekst: (basePriceNum <= 150 && totalPool <= 0) ? 'Wykorzystano wejście' : `Ważny do: ${nowaDataWygasnieciaStr}`, 
        blokadaDo: null, 
        powodBlokady: null, 
        zawieszonyOd: null, 
        zawieszonyDo: null, 
        historiaZawieszen: []
      };
      updatedKarnety = [...karnetyList, nowyKarnetObj];
    } else if (karnetyList.length > 0 && activationMode === 'after') {
      updatedKarnety = karnetyList.map((k: any, index: number) => {
        if (index === karnetyList.length - 1) {
          let baseDate = new Date();
          if (k.waznyDo) {
            const parts = k.waznyDo.split('-');
            if (parts.length === 3) baseDate = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
          }
          baseDate.setDate(baseDate.getDate() + dniWażności);
          nowaDataWygasnieciaStr = baseDate.toISOString().split('T')[0];
          return { 
            ...k, 
            nazwa: selectedBuyPass, 
            waznyDo: nowaDataWygasnieciaStr, 
            pozostaloWejsc: null, 
            poczatkoweWejsc: null, 
            cena: cenaStr, 
            zaznaczoneZajecia: allowedClasses,
            dostepDo: dostepDo,
            znizkaProcentowa: (basePriceNum <= 150) ? '' : effectiveDiscount.label, 
            statusTekst: `Ważny do: ${nowaDataWygasnieciaStr}` 
          };
        }
        return k;
      });
    } else {
      const dataWygasniecia = new Date();
      dataWygasniecia.setDate(dataWygasniecia.getDate() + dniWażności);
      nowaDataWygasnieciaStr = dataWygasniecia.toISOString().split('T')[0];
      const nowyKarnetObj = {
        id: Date.now(), 
        nazwa: selectedBuyPass, 
        waznyDo: nowaDataWygasnieciaStr, 
        pozostaloWejsc: null, 
        poczatkoweWejsc: null, 
        cena: cenaStr, 
        zaznaczoneZajecia: allowedClasses,
        dostepDo: dostepDo,
        znizkaProcentowa: (basePriceNum <= 150) ? '' : effectiveDiscount.label, 
        rata: '1 / 1', 
        statusTekst: `Ważny do: ${nowaDataWygasnieciaStr}`, 
        blokadaDo: null, 
        powodBlokady: null, 
        zawieszonyOd: null, 
        zawieszonyDo: null, 
        historiaZawieszen: []
      };
      updatedKarnety = [...karnetyList, nowyKarnetObj];
    }

    const currentWalletNum = parseFloat(currentUser.wallet.replace(/[^0-9.-]+/g, "")) || 0;
    const nowyStanPortfela = currentWalletNum - cenaWartosc;
    const nowyStanPortfelaStr = `${nowyStanPortfela.toFixed(2)} PLN`;
    const nowaHistoriaEntry = {
      id: Date.now(), 
      date: new Date().toISOString().replace('T', ' ').substring(0, 16), 
      type: `Zakup (Panel klienta): ${selectedBuyPass}${effectiveDiscount.label ? ` ${effectiveDiscount.label}` : ''}`,
      amount: `-${cenaWartosc.toFixed(2)} PLN`, 
      balance: nowyStanPortfelaStr
    };

    const updatedWalletHistory = [nowaHistoriaEntry, ...(currentUser.walletHistory || [])];
    const ostatecznaDataWygasniecia = updatedKarnety[updatedKarnety.length - 1]?.waznyDo || '';

    const updatedClient = { 
      ...currentUser, 
      karnetyKlubowicza: updatedKarnety, 
      pass: updatedKarnety.map((k: any) => k.nazwa).join(', '), 
      price: cenaStr, 
      expiresDate: ostatecznaDataWygasniecia, 
      wallet: nowyStanPortfelaStr, 
      walletHistory: updatedWalletHistory,
      ...(isContract ? { umowa_oplacona_do: nowaDataWygasnieciaStr, blokadaDo: null, powodBlokady: null } : {})
    };

    const dbPayload: any = { karnetyKlubowicza: updatedKarnety };
    if (isContract) {
      dbPayload.umowa_oplacona_do = nowaDataWygasnieciaStr;
      dbPayload.blokadaDo = null;
      dbPayload.powodBlokady = null;
    }
    if (currentUser.Cena !== undefined) dbPayload.Cena = cenaStr; 
    else if (currentUser.cena !== undefined) dbPayload.cena = cenaStr;
    if (currentUser.Portfel !== undefined) dbPayload.Portfel = nowyStanPortfelaStr; 
    else if (currentUser.portfel !== undefined) dbPayload.portfel = nowyStanPortfelaStr;

    const success = await updateSupabaseClient(updatedClient, dbPayload);
    if (success) {
      if (cenaWartosc > 0) {
        await supabase.from('transakcje').insert([{ 
          klient_id: currentUser.id, 
          typ_operacji: isContract ? 'zakup_umowy' : 'zakup_karnetu', 
          kwota: -cenaWartosc, 
          opis: `Zakup (Panel klienta): ${selectedBuyPass}${effectiveDiscount.label ? ` ${effectiveDiscount.label}` : ''}` 
        }]);
      }
      showToast(`Karnet zakupiony pomyślnie za ${cenaStr} (Ważny do: ${nowaDataWygasnieciaStr})!`);
      setSelectedBuyPass('');
      setIsBuyPassModalOpen(false);
    }
  };
    const handleDeleteClient = async (id: number) => {
    if (confirm("Czy na pewno chcesz całkowicie usunąć to konto?")) {
      await supabase.from('klienci').delete().eq('id', id);
      setTableActionClient(null);
      if (profileClient && profileClient.id === id) setProfileClient(null);
      loadData();
      showToast("Konto zostało usunięte.");
    }
  };

  const handleDeactivateClient = () => {
    if (confirm("Czy na pewno chcesz dezaktywować tego użytkownika?")) {
      showToast("Konto zostało dezaktywowane.", 'info');
      setTableActionClient(null);
    }
  };

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profileClient) return;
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
        const ctx = canvas.getContext('2d'); ctx?.drawImage(img, 0, 0, width, height);
        const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.7);
        
        const updatedClient = { ...profileClient, avatarUrl: compressedDataUrl };
        setProfileClient(updatedClient);
        
        const dbPayload = { avatarUrl: compressedDataUrl };
        await updateSupabaseClient(updatedClient, dbPayload);
        showToast("Zdjęcie profilowe zostało zaktualizowane!");
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleSavePassEditSubmit = async () => {
    if (!profileClient || !editingPassModal) return;
    if (!confirm("Czy na pewno chcesz zapisać zmiany w karnecie?")) return;
    const bazowyKarnet = dostepneKarnety.find(k => k.nazwa === editingPassModal.nazwa);
    const isContract = isContractPass(editingPassModal) || isContractPass(bazowyKarnet);
    const cenaRegularna = bazowyKarnet ? parseFloat(bazowyKarnet.cena) : null;
    const nowaCenaWartosc = parseFloat(editingPassModal.cena.replace(/[^0-9.]/g, '')) || 0;
    
    const allowedClasses = bazowyKarnet?.zaznaczoneZajecia || [];
    const dostepDo = bazowyKarnet?.dostep_do_zajec || 'wszystkich zajęć';

    let znizkaTekst = '';
    if (!isContract && cenaRegularna && cenaRegularna > 0 && nowaCenaWartosc < cenaRegularna && nowaCenaWartosc > 150) {
      const roznica = cenaRegularna - nowaCenaWartosc;
      const procent = Math.round((roznica / cenaRegularna) * 100);
      znizkaTekst = `(-${procent}%)`;
    }
    const uaktualnioneKarnety = (profileClient.karnetyKlubowicza || []).map((k: any) => {
      if (k.id === editingPassModal.id) {
        const isTimePassItem = isTimePass(editingPassModal);
        
        return {
          ...k, 
          nazwa: editingPassModal.nazwa, 
          waznyDo: editingPassModal.waznyDo, 
          pozostaloWejsc: isTimePassItem ? null : editingPassModal.pozostaloWejsc,
          poczatkoweWejsc: isTimePassItem ? null : (k.poczatkoweWejsc || editingPassModal.pozostaloWejsc),
          cena: editingPassModal.cena.includes('PLN') ? editingPassModal.cena : `${editingPassModal.cena} PLN`,
          zaznaczoneZajecia: allowedClasses,
          dostepDo: dostepDo,
          znizkaProcentowa: isContract ? '' : znizkaTekst, 
          rata: isContract ? editingPassModal.rata : (editingPassModal.rata || '1 / 1'), 
          isContract12M: isContract,
          contractSuspensionDaysLeft: isContract ? (editingPassModal.contractSuspensionDaysLeft ?? 30) : undefined,
          statusTekst: isContract ? `Umowa 12M (${editingPassModal.rata || '0 / 12'} • Ważny do: ${editingPassModal.waznyDo})` : `Ważny do: ${editingPassModal.waznyDo}`
        };
      }
      return k;
    });
    const updatedClient = { ...profileClient, karnetyKlubowicza: uaktualnioneKarnety, pass: uaktualnioneKarnety.map((k: any) => k.nazwa).join(', ') };
    const dbPayload: any = { karnetyKlubowicza: uaktualnioneKarnety };
    await updateSupabaseClient(updatedClient, dbPayload);
    setEditingPassModal(null);
    showToast("Karnet został zaktualizowany!");
  };

  const handleConfirmDeletePass = async (passId: number) => {
    if (!profileClient) return;
    if (!confirm("Czy na pewno chcesz usunąć ten karnet? Klient zostanie automatycznie wypisany ze wszystkich przyszłych zajęć.")) return;
    
    const now = new Date();
    let cancelledCount = 0;
    
    const { data: userSignups } = await supabase
      .from('zapisy_zajec')
      .select('*')
      .eq('klient_id', profileClient.id);

    if (userSignups && userSignups.length > 0) {
      for (const signup of userSignups) {
        const lastUnderscore = (signup.class_key || '').lastIndexOf('_');
        const classId = lastUnderscore !== -1 ? signup.class_key.substring(0, lastUnderscore) : signup.class_key;
        const dateStr = lastUnderscore !== -1 ? signup.class_key.substring(lastUnderscore + 1) : '';

        if (dateStr) {
          const classDetails = findClassDetails(classId, dateStr);
          if (classDetails) {
            const [sh = '00', sm = '00'] = (classDetails.start || '00:00').split(':');
            const classStartDateTime = new Date(
              classDetails.targetDayDate.getFullYear(),
              classDetails.targetDayDate.getMonth(),
              classDetails.targetDayDate.getDate(),
              parseInt(sh),
              parseInt(sm),
              0
            );

            if (classStartDateTime > now) {
              const keysToDelete = getKeysVariants(classId, dateStr, classDetails.targetDayDate.getFullYear());
              const classKey = `${classId}_${dateStr}`;
              const aktualni = zapisyNaZajecia[classKey] || [];

              await supabase
                .from('zapisy_zajec')
                .delete()
                .in('class_key', keysToDelete)
                .eq('klient_id', profileClient.id);
              cancelledCount++;

              await promoteWaitlistMember(classDetails, dateStr, aktualni, profileClient.id);
            }
          }
        }
      }
    }

    let updatedNadchodzace = profileClient.zapisyNadchodzace;
    if (typeof updatedNadchodzace === 'string') {
      try { updatedNadchodzace = JSON.parse(updatedNadchodzace); } catch(e) {}
    }
    if (Array.isArray(updatedNadchodzace)) {
      updatedNadchodzace = updatedNadchodzace.filter((z: any) => {
        if (!z.data) return false;
        const [d, m] = z.data.includes('-') 
          ? z.data.split('-').slice(1).reverse().map(Number) 
          : (z.data.includes('/') ? z.data.split('/').map(Number) : [1, 1]);
        const classDate = new Date(now.getFullYear(), m - 1, d, 23, 59, 59);
        return classDate < now;
      });
    }

    const uaktualnioneKarnety = (profileClient.karnetyKlubowicza || []).filter((k: any) => k.id !== passId);
    const updatedClient = { 
      ...profileClient, 
      karnetyKlubowicza: uaktualnioneKarnety, 
      pass: uaktualnioneKarnety.map((k: any) => k.nazwa).join(', ') || 'Brak karnetu', 
      zapisyNadchodzace: updatedNadchodzace
    };
    
    const dbPayload: any = { 
      karnetyKlubowicza: uaktualnioneKarnety, 
      zapisyNadchodzace: updatedNadchodzace 
    };

    await updateSupabaseClient(updatedClient, dbPayload);

    if (cancelledCount > 0) {
      await supabase.from('transakcje').insert([{
        klient_id: profileClient.id,
        typ_operacji: 'zajecia_wypis',
        opis: `Automatycznie wypisano z ${cancelledCount} przyszłych zajęć z powodu usunięcia karnetu.`
      }]);

      await supabase.from('booking_logs').insert([{
        action_type: 'PASS_DELETED_UNENROLLED',
        status: 'SUCCESS',
        reason: `Usunięto karnet dla ${profileClient.firstName} ${profileClient.lastName}. Wypisano z ${cancelledCount} przyszłych zajęć.`,
        rule_applied: 'pass_deletion_cleanup',
        payload: { klient_id: profileClient.id, cancelled_count: cancelledCount }
      }]);
    }

    setEditingPassModal(null);
    setIsGlobalPassMenuOpen(false);
    showToast(cancelledCount > 0 
      ? `Karnet usunięty. Wypisano z ${cancelledCount} przyszłych zajęć.` 
      : "Karnet został usunięty."
    );
  };

  const handleConfirmSuspendPass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileClient || !suspendPassTarget) return;
    let sOd = suspendStartDate;
    let sDo = suspendEndDate;
    if (suspendMode === 'days') {
      sOd = todayStr;
      const dni = parseInt(suspendPassDays || '0', 10);
      if (dni <= 0) { showToast("Liczba dni musi być większa od zera!", 'warning'); return; }
      const endDate = new Date();
      endDate.setDate(endDate.getDate() + dni);
      sDo = endDate.toISOString().split('T')[0];
    }
    if (new Date(sDo) < new Date(sOd)) {
      showToast("Planowana data zakończenia musi być późniejsza lub równa dacie początkowej!", 'error');
      return;
    }
    if (!confirm(`Czy na pewno chcesz zawiesić ten karnet od ${sOd} (planowo do ${sDo})? Rzeczywista liczba dni doliczona do ważności zostanie wyliczona przy odwieszeniu.`)) return;
    let karnetyList = Array.isArray(profileClient.karnetyKlubowicza) ? [...profileClient.karnetyKlubowicza] : [];
    const uaktualnioneKarnety = karnetyList.map((k: any) => {
      if (k.id === suspendPassTarget.id) { return { ...k, zawieszonyOd: sOd, zawieszonyDo: sDo }; }
      return k;
    });
    const updatedClient = { ...profileClient, karnetyKlubowicza: uaktualnioneKarnety };
    const dbPayload: any = { karnetyKlubowicza: uaktualnioneKarnety };
    const success = await updateSupabaseClient(updatedClient, dbPayload);
    if (success) {
      await handleAutoWypiszPoZawieszeniu(profileClient.id, sOd, sDo, suspendPassTarget.nazwa);
      showToast(`Karnet "${suspendPassTarget.nazwa}" został zawieszony.`);
      setIsSuspendModalOpen(false);
    }
  };

  const handleOdwiesKarnet = async (karnetTarget: any) => {
    if (!profileClient || !karnetTarget.zawieszonyOd) return;
    const dzisiaj = new Date();
    const start = new Date(karnetTarget.zawieszonyOd);
    dzisiaj.setHours(0, 0, 0, 0); start.setHours(0, 0, 0, 0);
    let diffDays = Math.floor((dzisiaj.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
    if (diffDays < 1) diffDays = 1;
    if (!confirm(`Karnet był zawieszony od ${karnetTarget.zawieszonyOd} (łącznie ${diffDays} dni). Czy na pewno chcesz go odwiesić i przedłużyć ważność o ${diffDays} dni?`)) return;
    
    let currentExpDate = new Date(karnetTarget.waznyDo);
    currentExpDate.setDate(currentExpDate.getDate() + diffDays);
    const newExpDateStr = currentExpDate.toISOString().split('T')[0];
    const historiaEntry = { id: Date.now(), od: karnetTarget.zawieszonyOd, do: todayStr, dni: diffDays };

    const isContract = isContractPass(karnetTarget);
    let updatedSuspensionDaysLeft = karnetTarget.contractSuspensionDaysLeft;
    let updatedTotalSuspendedDaysUsed = karnetTarget.totalSuspendedDaysUsed || 0;

    if (isContract) {
      const currentPool = karnetTarget.contractSuspensionDaysLeft !== undefined ? karnetTarget.contractSuspensionDaysLeft : 30;
      updatedSuspensionDaysLeft = Math.max(0, currentPool - diffDays);
      updatedTotalSuspendedDaysUsed += diffDays;
    }

    const uaktualnioneKarnety = (profileClient.karnetyKlubowicza || []).map((k: any) => {
      if (k.id === karnetTarget.id) {
        return { 
          ...k, 
          waznyDo: newExpDateStr, 
          statusTekst: isContract 
            ? `Umowa 12M (Rata ${k.rata || '0/12'} • Ważny do: ${newExpDateStr})` 
            : `Ważny do: ${newExpDateStr}`, 
          zawieszonyOd: null, 
          zawieszonyDo: null, 
          contractSuspensionDaysLeft: updatedSuspensionDaysLeft,
          totalSuspendedDaysUsed: updatedTotalSuspendedDaysUsed,
          historiaZawieszen: [historiaEntry, ...(k.historiaZawieszen || [])] 
        };
      }
      return k;
    });

    const updatedClient = { ...profileClient, karnetyKlubowicza: uaktualnioneKarnety };
    const dbPayload: any = { karnetyKlubowicza: uaktualnioneKarnety };
    const success = await updateSupabaseClient(updatedClient, dbPayload);
    if (success) showToast(`Karnet odwieszony! Przedłużono o ${diffDays} dni.`);
  };

  const handleConfirmBlockPass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileClient || !suspendPassTarget) return;
    let bOd = blockPassStartDate;
    let bDo = blockPassEndDate;
    if (blockMode === 'days') {
      bOd = todayStr;
      const dni = parseInt(blockPassDays || '0', 10);
      if (dni <= 0) { showToast("Liczba dni musi być większa od zera!", 'warning'); return; }
      const endDate = new Date(); endDate.setDate(endDate.getDate() + dni);
      bDo = endDate.toISOString().split('T')[0];
    }
    if (new Date(bDo) < new Date(bOd)) { showToast("Data końcowa blokady musi być późniejsza lub równa początkowej!", 'error'); return; }
    if (!confirm(`Czy na pewno chcesz zablokować ten karnet w okresie ${bOd} do ${bDo}? Użytkownik zostanie automatycznie wypisany z nadchodzących zajęć.`)) return;
    
    const powod = `Zablokowano w okresie ${bOd} do ${bDo}`;
    const now = new Date();
    let cancelledCount = 0;
    let doZwrotu = 0; // wypisania z zajęć spoza dostępów dodatkowych
    const { data: userSignups } = await supabase
      .from('zapisy_zajec')
      .select('*')
      .eq('klient_id', profileClient.id);

    if (userSignups && userSignups.length > 0) {
      for (const signup of userSignups) {
        const lastUnderscore = (signup.class_key || '').lastIndexOf('_');
        const classId = lastUnderscore !== -1 ? signup.class_key.substring(0, lastUnderscore) : signup.class_key;
        const dateStr = lastUnderscore !== -1 ? signup.class_key.substring(lastUnderscore + 1) : '';

        if (dateStr) {
          const classDetails = findClassDetails(classId, dateStr);
          if (classDetails) {
            const [sh = '00', sm = '00'] = (classDetails.start || '00:00').split(':');
            const classStartDateTime = new Date(
              classDetails.targetDayDate.getFullYear(),
              classDetails.targetDayDate.getMonth(),
              classDetails.targetDayDate.getDate(),
              parseInt(sh),
              parseInt(sm),
              0
            );
            
            if (classStartDateTime > now) {
              const keysToDelete = getKeysVariants(classId, dateStr, classDetails.targetDayDate.getFullYear());
              const classKey = `${classId}_${dateStr}`;
              const aktualni = zapisyNaZajecia[classKey] || [];

              await supabase
                .from('zapisy_zajec')
                .delete()
                .in('class_key', keysToDelete)
                .eq('klient_id', profileClient.id);
              cancelledCount++;
              if (!dostepObejmujeZajecia(profileClient, classDetails.title, classDetails.isoDateStr)) doZwrotu++;

              await promoteWaitlistMember(classDetails, dateStr, aktualni, profileClient.id);
            }
          }
        }
      }
    }

    const uaktualnioneKarnety = (profileClient.karnetyKlubowicza || []).map((k: any) => {
      if (k.id === suspendPassTarget.id) {
        let newPozostalo = k.pozostaloWejsc;
        if (isQuantityPass(k) && newPozostalo !== null && newPozostalo !== undefined && doZwrotu > 0) {
          const currentRemaining = parseInt(newPozostalo, 10) || 0;
          newPozostalo = currentRemaining + doZwrotu;
        }
        return { 
          ...k, 
          blokadaOd: bOd, 
          blokadaDo: bDo, 
          powodBlokady: powod,
          pozostaloWejsc: newPozostalo,
          zeroEntriesGraceUntil: null
        };
      }
      return k;
    });

    const updatedClient = { ...profileClient, karnetyKlubowicza: uaktualnioneKarnety, blokadaDo: bDo, powodBlokady: powod };
    const dbPayload: any = { karnetyKlubowicza: uaktualnioneKarnety, blokadaDo: bDo, powodBlokady: powod };
    
    const success = await updateSupabaseClient(updatedClient, dbPayload);
    if (success) { 
      if (cancelledCount > 0) {
        await supabase.from('transakcje').insert([{
          klient_id: profileClient.id,
          typ_operacji: 'zajecia_wypis',
          opis: `Automatycznie wypisano z ${cancelledCount} przyszłych zajęć z powodu blokady karnetu (${powod}). Zwrócono ${doZwrotu} wejść.`
        }]);
      }
      showToast(`Karnet został zablokowany do ${bDo}.`); 
      setIsSuspendModalOpen(false); 
      loadData();
    }
  };

  const handleCancelBlock = async (karnetTarget: any) => {
    if (!profileClient || !karnetTarget) return;
    if (!confirm("Czy na pewno chcesz usunąć blokadę tego karnetu?")) return;
    const isContract = isContractPass(karnetTarget);
    const endOfMonthStr = getContractEndOfMonthDate(todayStr);

    const uaktualnioneKarnety = (profileClient.karnetyKlubowicza || []).map((k: any) => {
      if (k.id === karnetTarget.id) { 
        return { ...k, blokadaOd: null, blokadaDo: null, powodBlokady: null }; 
      }
      return k;
    });

    const updatedClient = { 
      ...profileClient, 
      karnetyKlubowicza: uaktualnioneKarnety, 
      blokadaDo: null, 
      powodBlokady: null,
      ...(isContract ? { umowa_oplacona_do: endOfMonthStr } : {})
    };
    const dbPayload: any = { 
      karnetyKlubowicza: uaktualnioneKarnety, 
      blokadaDo: null, 
      powodBlokady: null,
      ...(isContract ? { umowa_oplacona_do: endOfMonthStr } : {})
    };
    await updateSupabaseClient(updatedClient, dbPayload);
    showToast("Blokada została odwołana.");
    setIsSuspendModalOpen(false);
  };

  const handleTopUpWalletSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileClient || !walletAmountInput) return;
    const kwotaZmiany = parseFloat(walletAmountInput);
    if (isNaN(kwotaZmiany)) return;
    const rodzajTekst = walletRodzaj === 'bonus' ? 'bonus' : 'doładowanie';
    if (!confirm(`Czy na pewno chcesz zmienić saldo portfela o kwotę ${kwotaZmiany > 0 ? '+' : ''}${kwotaZmiany.toFixed(2)} PLN (${rodzajTekst})?`)) return;

    // Zmiana przez funkcję w bazie (doładowanie albo bonus); stary sposób tylko, gdy funkcji jeszcze nie ma
    const wynik = await zmienPortfelAdmin(supabase, profileClient.id, kwotaZmiany, walletRodzaj, walletReasonInput);
    if (wynik.ok) {
      const nowyStr = `${wynik.portfel.toFixed(2)} PLN`;
      const zaktualizowany = { ...profileClient, wallet: nowyStr, Portfel: nowyStr, portfel: wynik.portfel, portfel_bonus: wynik.bonus };
      setKlienciList(prev => prev.map(c => c.id === zaktualizowany.id ? { ...c, wallet: nowyStr, Portfel: nowyStr, portfel: wynik.portfel, portfel_bonus: wynik.bonus } : c));
      setProfileClient(zaktualizowany);
      setWalletAmountInput(''); setWalletReasonInput(''); setWalletRodzaj('doladowanie'); setIsTopUpWalletOpen(false);
      showToast(walletRodzaj === 'bonus' ? 'Bonus w portfelu został zaktualizowany.' : 'Saldo portfela zostało zaktualizowane.');
      loadData();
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
    const currentWalletNum = parseFloat(String(profileClient.wallet).replace(/[^0-9.-]+/g, "")) || 0;
    const nowyStan = currentWalletNum + kwotaZmiany;
    const nowyStanStr = `${nowyStan.toFixed(2)} PLN`;
    const nowaHistoriaEntry = {
      id: Date.now(), 
      date: new Date().toISOString().replace('T', ' ').substring(0, 16), 
      type: walletReasonInput || (kwotaZmiany >= 0 ? 'Doładowanie portfela' : 'Korekta portfela'),
      amount: `${kwotaZmiany >= 0 ? '+' : ''}${kwotaZmiany.toFixed(2)} PLN`, 
      balance: nowyStanStr
    };
    const updatedWalletHistory = [nowaHistoriaEntry, ...(profileClient.walletHistory || [])];
    const updatedClient = { ...profileClient, wallet: nowyStanStr, walletHistory: updatedWalletHistory };
    const dbPayload: any = {};
    if (profileClient.Portfel !== undefined) dbPayload.Portfel = nowyStanStr;
    else if (profileClient.portfel !== undefined) dbPayload.portfel = nowyStanStr;
    await updateSupabaseClient(updatedClient, dbPayload);
    setWalletAmountInput(''); setWalletReasonInput(''); setIsTopUpWalletOpen(false);
    showToast("Saldo portfela zostało zaktualizowane.");
  };

  const getPrawdziweAktywneZapisy = (klientId: number) => {
    let count = 0;
    const now = new Date();
    const countedIsoKeys = new Set<string>();

    Object.entries(zapisyNaZajecia).forEach(([classKey, uczestnicy]) => {
      const lastUnderscore = classKey.lastIndexOf('_');
      const classId = lastUnderscore !== -1 ? classKey.substring(0, lastUnderscore) : classKey;
      const dateStr = lastUnderscore !== -1 ? classKey.substring(lastUnderscore + 1) : '';

      if (dateStr) {
        const classDetails = findClassDetails(classId, dateStr);
        if (classDetails) {
          const uniqueKey = `${classDetails.id}_${classDetails.isoDateStr}`;
          if (countedIsoKeys.has(uniqueKey)) return;

          const [sh = '00', sm = '00'] = (classDetails.start || '00:00').split(':');
          const classStartDateTime = new Date(
            classDetails.targetDayDate.getFullYear(),
            classDetails.targetDayDate.getMonth(),
            classDetails.targetDayDate.getDate(),
            parseInt(sh),
            parseInt(sm),
            0
          );

          if (classStartDateTime >= now) {
            if (Array.isArray(uczestnicy) && uczestnicy.some((u: any) => String(u.klient_id || u.id) === String(klientId))) {
              count++;
              countedIsoKeys.add(uniqueKey);
            }
          }
        }
      }
    });
    return count;
  };

  // OPTYMISTYCZNA OBSŁUGA OBECNOŚCI
  const toggleObecny = async (klientId: number) => {
    if (!selectedClass) return;
    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const keys = getKeysVariants(selectedClass.id, selectedClass.displayDate, classYear);
    const aktualni = zapisyNaZajecia[`${selectedClass.id}_${selectedClass.displayDate}`] || [];
    const szukany = aktualni.find(k => String(k.klient_id || k.id) === String(klientId));
    if (!szukany) return;
    const nowyStanObecny = !szukany.obecny;

    setZapisyNaZajecia(prev => {
      const updated = { ...prev };
      keys.forEach(k => {
        if (updated[k]) {
          updated[k] = updated[k].map(item => 
            String(item.klient_id || item.id) === String(klientId) ? { ...item, obecny: nowyStanObecny, nieobecny: false } : item
          );
        }
      });
      return updated;
    });

    if (szukany.zapis_id) {
      await supabase.from('zapisy_zajec').update({ obecny: nowyStanObecny, nieobecny: false }).eq('id', szukany.zapis_id);
    }
    await supabase
      .from('zapisy_zajec')
      .update({ obecny: nowyStanObecny, nieobecny: false })
      .in('class_key', keys)
      .eq('klient_id', klientId);
  };

  // OBSŁUGA NIEOBECNOŚCI: TRENER VS ADMIN
  const toggleNieobecnyAction = async (osobaZapisana: any, klient: any) => {
    if (!selectedClass) return;

    if (osobaZapisana.nieobecny) {
      const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
      const keys = getKeysVariants(selectedClass.id, selectedClass.displayDate, classYear);
      setZapisyNaZajecia(prev => {
        const updated = { ...prev };
        keys.forEach(k => {
          if (updated[k]) {
            updated[k] = updated[k].map(item => 
              String(item.klient_id || item.id) === String(klient.id) ? { ...item, nieobecny: false, obecny: false } : item
            );
          }
        });
        return updated;
      });
      if (osobaZapisana.zapis_id) {
        await supabase.from('zapisy_zajec').update({ nieobecny: false, obecny: false }).eq('id', osobaZapisana.zapis_id);
      }
      await supabase.from('zapisy_zajec').update({ nieobecny: false, obecny: false }).in('class_key', keys).eq('klient_id', klient.id);
      loadData();
    } else {
      if (appRole === 'trener') {
        await wykonajNieobecnoscDlaTrenera(osobaZapisana, klient);
      } else {
        setBlokadaZapisow(true);
        setDlugoscBlokady(String(bookingRules.absence_ban_days || 3));
        setClientToMarkAbsent(klient);
      }
    }
  };

  const wykonajNieobecnoscDlaTrenera = async (osobaZapisana: any, klient: any) => {
    if (!selectedClass) return;
    const classKey = `${selectedClass.id}_${selectedClass.displayDate}`;
    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const keys = getKeysVariants(selectedClass.id, selectedClass.displayDate, classYear);

    setZapisyNaZajecia(prev => {
      const updated = { ...prev };
      keys.forEach(k => {
        if (updated[k]) {
          updated[k] = updated[k].map(item => 
            String(item.klient_id || item.id) === String(klient.id) ? { ...item, obecny: false, nieobecny: true } : item
          );
        }
      });
      return updated;
    });

    if (osobaZapisana.zapis_id) {
      await supabase.from('zapisy_zajec').update({ obecny: false, nieobecny: true }).eq('id', osobaZapisana.zapis_id);
    }
    await supabase.from('zapisy_zajec').update({ obecny: false, nieobecny: true }).in('class_key', keys).eq('klient_id', klient.id);

    const dni = 3;
    const dataWygaśnięcia = new Date();
    dataWygaśnięcia.setDate(dataWygaśnięcia.getDate() + dni);
    const dataStr = `${dataWygaśnięcia.getFullYear()}-${String(dataWygaśnięcia.getMonth() + 1).padStart(2, '0')}-${String(dataWygaśnięcia.getDate()).padStart(2, '0')}`;
    const powod = `Blokada zapisów na 3 dni za nieobecność na treningu ${selectedClass.title} w dniu ${selectedClass.displayDate}.`;

    let updatedClientKarnety = (klient.karnetyKlubowicza || []).map((k: any) => ({
      ...k,
      blokadaDo: dataStr,
      powodBlokady: powod
    }));

    await supabase.from('klienci').update({
      blokadaDo: dataStr,
      powodBlokady: powod,
      karnetyKlubowicza: updatedClientKarnety
    }).eq('id', klient.id);

    const durationText = calculateDuration(selectedClass.start, selectedClass.end);

    await supabase.from('transakcje').insert([{
      klient_id: klient.id,
      typ_operacji: 'nieobecnosc_trener',
      class_key: classKey,
      opis: `${klient.firstName} ${klient.lastName} - Trener oznaczył NIEOBECNOŚĆ na: ${selectedClass.title} (${selectedClass.displayDate} ${selectedClass.start}-${selectedClass.end || ''}, ${durationText}). Nałożono 3 dni blokady zapisów (do ${dataStr}). Wejście NIE zostało zwrócone.`
    }]);

    await supabase.from('booking_logs').insert([{
      action_type: 'TRAINER_MARKED_ABSENT',
      status: 'BLOCKED',
      reason: `Trener oznaczył nieobecność klubowicza ID:${klient.id}. Blokada do ${dataStr}. Brak zwrotu wejścia.`,
      rule_applied: 'trainer_absence_auto_ban',
      payload: { klient_id: klient.id, class_key: classKey, ban_until: dataStr }
    }]);

    await handleAutoWypiszPoZablokowaniu(klient.id, klient, powod, classKey);

    showToast(`Oznaczono nieobecność. Nałożono 3 dni blokady zapisów na ${klient.firstName} ${klient.lastName}.`);
    loadData();
  };

  const handleKlubowiczZapiszSie = async () => {
    if (!currentUser || !selectedClass) return;
    
    if (isSubmittingRef.current || isSubmittingBooking) return;
    isSubmittingRef.current = true;
    setIsSubmittingBooking(true);
    
    try {
      // 1. WERYFIKACJA ZADŁUŻENIA PORTFELA
      const walletVal = parseFloat(String(currentUser.wallet || currentUser.Portfel || '0').replace(/[^0-9.-]+/g, "")) || 0;
      if (walletVal < 0) { 
        showToast(`Posiadasz zadłużenie na koncie (${currentUser.wallet || currentUser.Portfel})! Ureguluj portfel, aby móc się zapisywać.`, 'error'); 
        return; 
      }

      const karnetyUzytkownika = currentUser.karnetyKlubowicza || [];
      const dzisiajDateObj = new Date();
      dzisiajDateObj.setHours(0, 0, 0, 0);
      const todayDateOnly = dzisiajDateObj.toISOString().split('T')[0];

      // PRECYZYJNE WYLICZENIE DATY WYBRANYCH ZAJĘĆ
      const now = new Date();
      const classKeyStr = `${selectedClass.id}_${selectedClass.displayDate}`;
      const lastUnderscore = classKeyStr.lastIndexOf('_');
      const dateStr = lastUnderscore !== -1 ? classKeyStr.substring(lastUnderscore + 1) : '';
      let d = 1, m = 1;
      if (dateStr.includes('/')) {
        [d, m] = dateStr.split('/').map(Number);
      } else if (dateStr.includes('-')) {
        const p = dateStr.split('-').map(Number);
        m = p[1];
        d = p[2];
      }
      const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : now.getFullYear();
      const [sh = '00', sm = '00'] = (selectedClass.start || '00:00').split(':');
      const classStartDateTime = new Date(classYear, m - 1, d, parseInt(sh), parseInt(sm), 0);
      const calcClassDateStr = selectedClass.isoDate || `${classYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

      // 2. BEZWZGLĘDNA BLOKADA: KARNET MUSI OBOWIĄZYWAĆ W DNIU TRENINGU (waznyOd <= dataZajec <= waznyDo)
      const karnetWygasaPrzedTreningiem = karnetyUzytkownika.some((k: any) => {
        if (!k || isContractPass(k)) return false;
        return k.waznyDo && k.waznyDo >= todayDateOnly && k.waznyDo < calcClassDateStr;
      });

      const posiadaAktywnyKarnet = karnetyUzytkownika.some((k: any) => {
        if (!k) return false;
        const passStart = getPassStartDate(k);
        if (passStart && calcClassDateStr < passStart) return false;
        if (isContractPass(k)) return true;
        if (k.waznyDo && k.waznyDo < todayDateOnly) return false;
        if (k.waznyDo && k.waznyDo < calcClassDateStr) return false;
        if (isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined) {
          if (parseInt(k.pozostaloWejsc, 10) <= 0) return false;
        }
        return true;
      });

      if (karnetyUzytkownika.length === 0 || !posiadaAktywnyKarnet) {
        const futurePass = karnetyUzytkownika.find((k: any) => {
          const pStart = getPassStartDate(k);
          return pStart && calcClassDateStr < pStart;
        });

        const reasonMsg = futurePass
          ? `Twój karnet "${futurePass.nazwa}" zaczyna obowiązywać dopiero od ${getPassStartDate(futurePass)} (wybrane zajęcia: ${calcClassDateStr}).`
          : karnetWygasaPrzedTreningiem
          ? `Twój karnet wygasa przed terminem tych zajęć (Trening: ${calcClassDateStr}). Przedłuż karnet, aby zarezerwować miejsce.`
          : "Twój karnet wygasł lub wyczerpałeś wejścia. Kup lub przedłuż karnet w zakładce Karnety.";

        await supabase.from('booking_logs').insert([{
          action_type: 'BOOKING_BLOCKED',
          status: 'BLOCKED',
          reason: `${currentUser.firstName || 'Klubowicz'}: ${reasonMsg}`,
          rule_applied: futurePass ? 'pass_not_started_yet' : (karnetWygasaPrzedTreningiem ? 'pass_expired_before_class' : 'no_active_pass'),
          payload: { klient_id: currentUser.id, class_id: selectedClass.id, class_date: calcClassDateStr }
        }]);
        showToast(`Nie możesz zapisać się na zajęcia! ${reasonMsg}`, 'error');
        return;
      }
      
      const passAllowsThisClass = karnetyUzytkownika.some((k: any) => {
        if (!k) return false;
        const passStart = getPassStartDate(k);
        if (passStart && calcClassDateStr < passStart) return false;
        if (!isContractPass(k) && k.waznyDo && (k.waznyDo < todayDateOnly || k.waznyDo < calcClassDateStr)) return false;
        if (isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined) {
          if (parseInt(k.pozostaloWejsc, 10) <= 0) return false;
        }
        return checkPassAllowsClass(k, selectedClass.title, dostepneKarnety);
      });
      // Dostęp dodatkowy (np. HYROX Kraków) wystarcza obok aktywnego karnetu (sprawdzonego wyżej) i nie zabiera wejścia.
      const dostepNaZajecia = dostepObejmujeZajecia(currentUser, selectedClass.title, calcClassDateStr);

      if (!passAllowsThisClass && !dostepNaZajecia) {
        const activePassesOnDate = karnetyUzytkownika.filter((k: any) => {
          const pStart = getPassStartDate(k);
          if (pStart && calcClassDateStr < pStart) return false;
          if (!isContractPass(k) && k.waznyDo && (k.waznyDo < todayDateOnly || k.waznyDo < calcClassDateStr)) return false;
          return true;
        });
        const futureOpenPass = karnetyUzytkownika.find((k: any) => {
          const pStart = getPassStartDate(k);
          return pStart && calcClassDateStr < pStart && checkPassAllowsClass(k, selectedClass.title, dostepneKarnety);
        });

        const errorMsg = futureOpenPass && activePassesOnDate.length > 0
          ? `W dniu ${calcClassDateStr} obowiązuje Twój karnet "${activePassesOnDate[0].nazwa}", który nie obejmuje zajęć "${selectedClass.title}". Karnet "${futureOpenPass.nazwa}" zacznie obowiązywać dopiero od ${getPassStartDate(futureOpenPass)}.`
          : `Twój karnet nie upoważnia do zapisu na zajęcia "${selectedClass.title}"! Wybierz odpowiedni karnet w zakładce Karnety.`;

        await supabase.from('booking_logs').insert([{
          action_type: 'BOOKING_BLOCKED',
          status: 'BLOCKED',
          reason: `${currentUser.firstName || 'Klubowicz'}: ${errorMsg}`,
          rule_applied: 'pass_class_restriction',
          payload: { klient_id: currentUser.id, class_id: selectedClass.id, class_title: selectedClass.title, class_date: calcClassDateStr }
        }]);
        showToast(errorMsg, 'error');
        return;
      }

      const classKeyCurrent = `${selectedClass.id}_${selectedClass.displayDate}`;
      const zapisaniCurrent = zapisyNaZajecia[classKeyCurrent] || [];
      const autoCancelStatus = checkClassAutoCancellation(selectedClass, selectedClass.displayDate, zapisaniCurrent);
      
      if (selectedClass.isOdwołane || selectedClass.isUsunięte || autoCancelStatus.isAutoCancelled) { 
        showToast(autoCancelStatus.isAutoCancelled ? autoCancelStatus.reason : "Nie można zapisać się na odwołane lub usunięte zajęcia!", 'error'); 
        return; 
      }
      
      const dzisiajData = todayStr;

      const clientBanDate = currentUser.blokadaDo || currentUser.blokada_do;
      const isClientBlocked = clientBanDate && String(clientBanDate) >= dzisiajData;
      const isPassBlocked = (currentUser.karnetyKlubowicza || []).some((k: any) => k.blokadaDo && String(k.blokadaDo) >= dzisiajData);
      
      if (isClientBlocked || isPassBlocked) { 
        const errReason = currentUser.powodBlokady || (isClientBlocked ? `Twoje konto posiada aktywną blokadę do ${clientBanDate}.` : 'Twój karnet posiada aktywną blokadę.');
        await supabase.from('booking_logs').insert([{
          action_type: 'BOOKING_BLOCKED',
          status: 'BLOCKED',
          reason: `${currentUser.firstName || 'Klubowicz'}: ${errReason}`,
          rule_applied: 'absence_ban',
          payload: { klient_id: currentUser.id, class_id: selectedClass.id }
        }]);
        showToast(`Nie możesz się zapisać! ${errReason}`, 'error'); 
        return; 
      }

      const isPassSuspended = (currentUser.karnetyKlubowicza || []).some((k: any) => {
        if (k.zawieszonyOd) {
           const sOd = k.zawieszonyOd;
           const sDo = k.zawieszonyDo || '9999-12-31';
           return calcClassDateStr >= sOd && calcClassDateStr <= sDo;
        }
        return false;
      });

      if (isPassSuspended) {
        showToast(`Twój karnet jest zawieszony w dniu tych zajęć (${calcClassDateStr}).`, 'warning');
        return;
      }

      const classKey = `${selectedClass.id}_${selectedClass.displayDate}`;
      const allVariantKeys = getKeysVariants(selectedClass.id, selectedClass.displayDate, classYear);

      const { data: liveSignupsDb } = await supabase
        .from('zapisy_zajec')
        .select('id, status, klient_id')
        .in('class_key', allVariantKeys);

      const actualDbSignups = liveSignupsDb || [];
      if (actualDbSignups.some(k => String(k.klient_id) === String(currentUser.id))) { 
        showToast("Jesteś już zapisany na te zajęcia!", 'info'); 
        return; 
      }

      const activePassForClassDate = karnetyUzytkownika.find((k: any) =>
        isPassValidForClassDate(k, calcClassDateStr, todayDateOnly) &&
        checkPassAllowsClass(k, selectedClass.title, dostepneKarnety)
      ) || karnetyUzytkownika.find((k: any) =>
        isPassValidForClassDate(k, calcClassDateStr, todayDateOnly)
      ) || karnetyUzytkownika[0];

      const userFullName = `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim().toLowerCase();
      const userIndividualLimit = indywidualneLimity.find((l: any) => 
        (l.klubowicz_id && String(l.klubowicz_id) === String(currentUser.id)) ||
        (l.klubowicz_nazwa && l.klubowicz_nazwa.trim().toLowerCase() === userFullName)
      );

      let bookingWindowDays = 14;
      let isIndividualRuleApplied = false;

      if (userIndividualLimit && Number(userIndividualLimit.dni_w_przod) > 0) {
        bookingWindowDays = Number(userIndividualLimit.dni_w_przod);
        isIndividualRuleApplied = true;
      } else {
        const passName = activePassForClassDate
          ? activePassForClassDate.nazwa
          : (currentUser.pass || 'OPEN');
        bookingWindowDays = bookingRules.booking_window_per_pass?.[passName] ?? bookingRules.booking_window_days ?? 14;
      }

      const maxBookingDate = new Date();
      maxBookingDate.setDate(maxBookingDate.getDate() + bookingWindowDays);
      maxBookingDate.setHours(23, 59, 59, 999);

      if (classStartDateTime > maxBookingDate) {
        const reason = isIndividualRuleApplied
          ? `Posiadasz indywidualne ograniczenie zapisów do ${bookingWindowDays} dni w przód.`
          : `Dla Twojego karnetu zapisy otwierają się ${bookingWindowDays} dni przed terminem zajęć.`;

        await supabase.from('booking_logs').insert([{
          action_type: 'BOOKING_BLOCKED',
          status: 'BLOCKED',
          reason: `${currentUser.firstName || 'Klubowicz'}: ${reason}`,
          rule_applied: isIndividualRuleApplied ? 'INDYWIDUALNY_LIMIT_ZAPISOW' : 'booking_window_per_pass',
          payload: { klient_id: currentUser.id, class_key: classKey, window_days: bookingWindowDays, is_individual: isIndividualRuleApplied }
        }]);
        showToast(`Nie możesz się zapisać! ${reason}`, 'error');
        return;
      }

      const trainingName = (selectedClass.title || '').trim();
      let cutoffMinutes = bookingRules.booking_cutoff_minutes;
      if (bookingRules.booking_cutoff_per_class) {
        const foundKey = Object.keys(bookingRules.booking_cutoff_per_class).find(k => areClassNamesMatching(k, trainingName));
        if (foundKey && bookingRules.booking_cutoff_per_class[foundKey] !== null && bookingRules.booking_cutoff_per_class[foundKey] !== undefined) {
          cutoffMinutes = bookingRules.booking_cutoff_per_class[foundKey];
        }
      }

      if (cutoffMinutes !== null && cutoffMinutes !== undefined && cutoffMinutes > 0) {
        const cutoffMs = cutoffMinutes * 60 * 1000;
        const diffMs = classStartDateTime.getTime() - now.getTime();
        if (diffMs > 0 && diffMs < cutoffMs) {
          const reason = `Zapisy na "${trainingName}" są blokowane na ${cutoffMinutes} minut przed rozpoczęciem.`;
          await supabase.from('booking_logs').insert([{
            action_type: 'BOOKING_BLOCKED',
            status: 'BLOCKED',
            reason: `${currentUser.firstName || 'Klubowicz'}: ${reason}`,
            rule_applied: 'booking_cutoff_per_class',
            payload: { klient_id: currentUser.id, class_key: classKey, training: trainingName, cutoff: cutoffMinutes }
          }]);
          showToast(`Nie możesz się zapisać! ${reason}`, 'error');
          return;
        }
      }

      const maxSameType = bookingRules.max_daily_same_type_bookings ?? 1;
      if (maxSameType < 999) {
        let sameTypeCount = 0;
        const stdDnia = zapisaneZajecia.map(item => ({ ...item, displayDate: selectedClass.displayDate }));
        const jednorazDnia = jednorazoweZajecia.filter(j => j.displayDate === selectedClass.displayDate);
        const allClassesDnia = [...stdDnia, ...jednorazDnia];

        allClassesDnia.forEach(c => {
          const cKey = `${c.id}_${selectedClass.displayDate}`;
          const cTitle = (c.title || '').trim().toLowerCase();
          const sTitle = (selectedClass.title || '').trim().toLowerCase();
          if (cTitle === sTitle && zapisyNaZajecia[cKey]) {
            if (zapisyNaZajecia[cKey].some((u: any) => String(u.klient_id || u.id) === String(currentUser.id))) {
              sameTypeCount++;
            }
          }
        });

        if (sameTypeCount >= maxSameType) {
          const reason = `Osiągnąłeś limit (${maxSameType}) zapisów na trening "${selectedClass.title}" w tym dniu.`;
          await supabase.from('booking_logs').insert([{
            action_type: 'BOOKING_BLOCKED',
            status: 'BLOCKED',
            reason: `${currentUser.firstName || 'Klubowicz'}: ${reason}`,
            rule_applied: 'max_daily_same_type_bookings',
            payload: { klient_id: currentUser.id, class_key: classKey, same_type_limit: maxSameType }
          }]);
          showToast(`Nie możesz się zapisać! ${reason}`, 'error');
          return;
        }
      }

      let dailyLimit = bookingRules.max_daily_bookings !== null && bookingRules.max_daily_bookings !== undefined
        ? bookingRules.max_daily_bookings
        : Infinity;

      if (activePassForClassDate) {
        const passDef = dostepneKarnety.find((k: any) => k.nazwa === activePassForClassDate.nazwa);
        if (passDef) {
          let meta: any = {};
          try { meta = typeof passDef.inne_ustawienia === 'string' ? JSON.parse(passDef.inne_ustawienia) : (passDef.inne_ustawienia || {}); } catch(e) {}
          const typLimitu = meta.dziennyLimit || passDef.dziennyLimit;
          const iloscLimitu = meta.niestandardowyDziennyIlosc || passDef.niestandardowyDziennyIlosc;
          if (typLimitu === 'Niestandardowy') {
            dailyLimit = Math.min(dailyLimit, parseInt(iloscLimitu, 10) || Infinity);
          }
        }
      }

      let userSignupsOnThisDate = 0;
      const countedDayClassKeys = new Set<string>();
      Object.entries(zapisyNaZajecia).forEach(([cKey, uczestnicy]) => {
        if (cKey.includes(`_${selectedClass.displayDate}`) || cKey.endsWith(`_${selectedClass.displayDate}`)) {
          const lastUnderscore = cKey.lastIndexOf('_');
          const classId = lastUnderscore !== -1 ? cKey.substring(0, lastUnderscore) : cKey;
          const normalizedKey = `${classId}_${selectedClass.displayDate}`;
          if (!countedDayClassKeys.has(normalizedKey)) {
            if (Array.isArray(uczestnicy) && uczestnicy.some((u: any) => String(u.klient_id || u.id) === String(currentUser.id))) {
              userSignupsOnThisDate++;
              countedDayClassKeys.add(normalizedKey);
            }
          }
        }
      });

      if (userSignupsOnThisDate >= dailyLimit) { 
        const reason = `Wykorzystałeś już swój dzienny limit wejść na ten dzień (${dailyLimit}).`;
        await supabase.from('booking_logs').insert([{
          action_type: 'BOOKING_BLOCKED',
          status: 'BLOCKED',
          reason: `${currentUser.firstName || 'Klubowicz'}: ${reason}`,
          rule_applied: 'max_daily_bookings',
          payload: { klient_id: currentUser.id, class_key: classKey, daily_limit: dailyLimit }
        }]);
        showToast(`Nie możesz się zapisać! ${reason}`, 'error'); 
        return; 
      }

      const limitZajec = selectedClass.limit || 12;
      const liveGlownaCount = actualDbSignups.filter((u: any) => u.status === 'zapisany').length;
      const isWaitlistTarget = liveGlownaCount >= limitZajec;

      if (isWaitlistTarget) {
        setSelectedWaitlistCutoff(30);
        setIsWaitlistModalOpen(true);
        return;
      }
      
      if (!confirm("Czy na pewno chcesz zapisać się na te zajęcia?")) return;

      const { data: insertedSignup, error } = await supabase.from('zapisy_zajec').insert([
        { class_key: classKey, klient_id: currentUser.id, status: 'zapisany', waitlist_cutoff_minutes: null, obecny: false }
      ]).select('id').maybeSingle();
      
      if (error) { 
        showToast(`Nie udało się zapisać na zajęcia: ${error.message}`, 'error'); 
        loadData();
        return; 
      }

      const newEntry = {
        zapis_id: insertedSignup?.id,
        id: currentUser.id,
        klient_id: currentUser.id,
        firstName: currentUser.firstName,
        lastName: currentUser.lastName,
        status: 'zapisany',
        waitlist_cutoff_minutes: null,
        obecny: false,
        nieobecny: false
      };

      setZapisyNaZajecia(prev => {
        const updated = { ...prev };
        allVariantKeys.forEach(vk => {
          if (!updated[vk]) updated[vk] = [];
          if (!updated[vk].some((item: any) => String(item.klient_id || item.id) === String(currentUser.id))) {
            updated[vk] = [...updated[vk], newEntry];
          }
        });
        return updated;
      });

      let updatedKarnety = [...(currentUser.karnetyKlubowicza || [])];
      let passIndex = updatedKarnety.findIndex((k: any) =>
        isQuantityPass(k) &&
        k.pozostaloWejsc !== null &&
        k.pozostaloWejsc !== undefined &&
        parseInt(k.pozostaloWejsc, 10) > 0 &&
        isPassValidForClassDate(k, calcClassDateStr, todayDateOnly) &&
        checkPassAllowsClass(k, selectedClass.title, dostepneKarnety)
      );
      if (passIndex === -1) {
        passIndex = updatedKarnety.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined && parseInt(k.pozostaloWejsc, 10) > 0);
      }
      if (dostepNaZajecia) passIndex = -1; // zajęcia z dostępu dodatkowego – bez zabierania wejścia

      if (passIndex !== -1) {
        const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10);
        if (!isNaN(currentRemaining) && currentRemaining > 0) {
          const nextRemaining = currentRemaining - 1;
          const passPriceNum = parseFloat(String(updatedKarnety[passIndex].cena || '0').replace(/[^0-9.-]/g, '')) || 0;
          const isLowPrice = passPriceNum <= 150;
          
          let graceDate = null;
          let statusText = updatedKarnety[passIndex].statusTekst;

          if (nextRemaining === 0) {
            if (isLowPrice) {
              graceDate = null;
              statusText = (updatedKarnety[passIndex].poczatkoweWejsc === 1 || (updatedKarnety[passIndex].nazwa || '').toLowerCase().includes('1 wejście') || (updatedKarnety[passIndex].nazwa || '').toLowerCase().includes('pojedyncz'))
                ? 'Wykorzystano wejście'
                : 'Wykorzystano wejścia';
            } else {
              graceDate = null;
              statusText = `Zarezerwowano wejścia (wygasa ${updatedKarnety[passIndex].waznyDo || todayDateOnly})`;
            }
          }

          updatedKarnety[passIndex] = {
            ...updatedKarnety[passIndex],
            pozostaloWejsc: nextRemaining,
            zeroEntriesGraceUntil: graceDate,
            statusTekst: statusText
          };
          await zuzyjWejscieZKarnetu(currentUser.id, updatedKarnety, passIndex, classKey);
        }
      }

      const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
      const dayOfWeekName = dayNames[classStartDateTime.getDay()];
      const formattedFullDate = `${dayOfWeekName}, ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${classYear}`;
      const durationText = calculateDuration(selectedClass.start, selectedClass.end);
      const oblozenieStr = `${liveGlownaCount + 1}/${limitZajec}`;
      
      await supabase.from('transakcje').insert([{ 
        klient_id: currentUser.id, 
        typ_operacji: 'zajecia_zapis', 
        class_key: classKey, 
        opis: `${currentUser.firstName || 'Klubowicz'} ${currentUser.lastName || ''} - Zapis na trening: ${selectedClass.title} (${formattedFullDate} ${selectedClass.start}-${selectedClass.end || ''}, ${durationText}). Status: ✅ Lista główna. Obłożenie: ${oblozenieStr}${dostepNaZajecia ? ` (dostęp dodatkowy: ${dostepNaZajecia.nazwa} – bez wejścia)` : ''}` 
      }]);

      await supabase.from('booking_logs').insert([{
        action_type: 'BOOKING_SUCCESS',
        status: 'SUCCESS',
        reason: `${currentUser.firstName || 'Klubowicz'} zapisany do ${classKey} (zapisany)`,
        rule_applied: isIndividualRuleApplied ? 'INDYWIDUALNY_LIMIT_ZAPISOW' : 'VALIDATION_PASSED',
        payload: { klient_id: currentUser.id, class_key: classKey, status: 'zapisany', is_individual: isIndividualRuleApplied }
      }]);

      showToast("Zostałeś pomyślnie zapisany na zajęcia!");
      setSelectedClass(null);
      loadData();
    } finally {
      isSubmittingRef.current = false;
      setIsSubmittingBooking(false);
    }
  };
  const handleConfirmWaitlistSignup = async (cutoffMinutes: number) => {
    if (!currentUser || !selectedClass) return;
    
    if (isSubmittingRef.current || isSubmittingBooking) return;
    isSubmittingRef.current = true;
    setIsSubmittingBooking(true);

    try {
      const classKey = `${selectedClass.id}_${selectedClass.displayDate}`;
      const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
      const allVariantKeys = getKeysVariants(selectedClass.id, selectedClass.displayDate, classYear);
      
      const { data: liveDbCheck } = await supabase
        .from('zapisy_zajec')
        .select('id')
        .in('class_key', allVariantKeys)
        .eq('klient_id', currentUser.id);

      if (liveDbCheck && liveDbCheck.length > 0) {
        showToast("Już znajdujesz się na liście uczestników dla tych zajęć.", 'info');
        setIsWaitlistModalOpen(false);
        return;
      }

      const aktualni = zapisyNaZajecia[classKey] || [];

      const { data: insertedWaitlist, error } = await supabase.from('zapisy_zajec').insert([
        { class_key: classKey, klient_id: currentUser.id, status: 'krzesełko', waitlist_cutoff_minutes: cutoffMinutes, obecny: false }
      ]).select('id').maybeSingle();

      if (error) {
        showToast(`Nie udało się zapisać na listę rezerwową: ${error.message}`, 'error');
        loadData();
        return;
      }

      const waitlistEntry = {
        zapis_id: insertedWaitlist?.id,
        id: currentUser.id,
        klient_id: currentUser.id,
        firstName: currentUser.firstName,
        lastName: currentUser.lastName,
        status: 'krzesełko',
        waitlist_cutoff_minutes: cutoffMinutes,
        obecny: false,
        nieobecny: false
      };
      setZapisyNaZajecia(prev => {
        const updated = { ...prev };
        allVariantKeys.forEach(vk => {
          if (!updated[vk]) updated[vk] = [];
          if (!updated[vk].some((item: any) => String(item.klient_id || item.id) === String(currentUser.id))) {
            updated[vk] = [...updated[vk], waitlistEntry];
          }
        });
        return updated;
      });
      const waitlistClassDateStr = selectedClass.isoDate || (() => {
        let wd = 1, wm = 1;
        if (selectedClass.displayDate?.includes('/')) {
          [wd, wm] = selectedClass.displayDate.split('/').map(Number);
        } else if (selectedClass.displayDate?.includes('-')) {
          const wp = selectedClass.displayDate.split('-').map(Number);
          wm = wp[1]; wd = wp[2];
        }
        return `${classYear}-${String(wm).padStart(2, '0')}-${String(wd).padStart(2, '0')}`;
      })();

      let updatedKarnety = [...(currentUser.karnetyKlubowicza || [])];
      let passIndex = updatedKarnety.findIndex((k: any) =>
        isQuantityPass(k) &&
        k.pozostaloWejsc !== null &&
        k.pozostaloWejsc !== undefined &&
        parseInt(k.pozostaloWejsc, 10) > 0 &&
        isPassValidForClassDate(k, waitlistClassDateStr, todayDateOnly) &&
        checkPassAllowsClass(k, selectedClass.title, dostepneKarnety)
      );
      if (passIndex === -1) {
        passIndex = updatedKarnety.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined && parseInt(k.pozostaloWejsc, 10) > 0);
      }
      if (dostepObejmujeZajecia(currentUser, selectedClass.title, waitlistClassDateStr)) passIndex = -1; // dostęp dodatkowy – bez wejścia

      if (passIndex !== -1) {
        const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10);
        if (!isNaN(currentRemaining) && currentRemaining > 0) {
          const nextRemaining = currentRemaining - 1;
          const passPriceNum = parseFloat(String(updatedKarnety[passIndex].cena || '0').replace(/[^0-9.-]/g, '')) || 0;
          const isLowPrice = passPriceNum <= 150;
          
          let graceDate = null;
          let statusText = updatedKarnety[passIndex].statusTekst;

          if (nextRemaining === 0) {
            if (isLowPrice) {
              graceDate = null;
              statusText = (updatedKarnety[passIndex].poczatkoweWejsc === 1 || (updatedKarnety[passIndex].nazwa || '').toLowerCase().includes('1 wejście') || (updatedKarnety[passIndex].nazwa || '').toLowerCase().includes('pojedyncz'))
                ? 'Wykorzystano wejście'
                : 'Wykorzystano wejścia';
            } else {
              graceDate = null;
              statusText = `Zarezerwowano wejścia (wygasa ${updatedKarnety[passIndex].waznyDo || todayDateOnly})`;
            }
          }

          updatedKarnety[passIndex] = {
            ...updatedKarnety[passIndex],
            pozostaloWejsc: nextRemaining,
            zeroEntriesGraceUntil: graceDate,
            statusTekst: statusText
          };
          await zuzyjWejscieZKarnetu(currentUser.id, updatedKarnety, passIndex, classKey);
        }
      }

      let d = 1, m = 1;
      if (selectedClass.displayDate.includes('/')) {
        [d, m] = selectedClass.displayDate.split('/').map(Number);
      } else if (selectedClass.displayDate.includes('-')) {
        const p = selectedClass.displayDate.split('-').map(Number);
        m = p[1]; d = p[2];
      }
      const classDateObj = new Date(classYear, m - 1, d);
      const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
      const dayOfWeekName = dayNames[classDateObj.getDay()];
      const formattedFullDate = `${dayOfWeekName}, ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${classYear}`;
      const durationText = calculateDuration(selectedClass.start, selectedClass.end);

      const rezerwaCount = aktualni.filter((u: any) => u.status === 'krzesełko').length + 1;
      const cutoffLabel = cutoffMinutes >= 60 ? `${cutoffMinutes / 60}h` : `${cutoffMinutes} min`;

      await supabase.from('transakcje').insert([{ 
        klient_id: currentUser.id, 
        typ_operacji: 'zajecia_zapis', 
        class_key: classKey, 
        opis: `${currentUser.firstName || 'Klubowicz'} ${currentUser.lastName || ''} - Zapis na listę rezerwową (krzesełko #${rezerwaCount}): ${selectedClass.title} (${formattedFullDate} ${selectedClass.start}-${selectedClass.end || ''}, ${durationText}). Czas gotowości: ${cutoffLabel} przed startem. Status: 🪑 Krzesełko.` 
      }]);

      await supabase.from('booking_logs').insert([{
        action_type: 'WAITLIST_JOIN',
        status: 'SUCCESS',
        reason: `${currentUser.firstName || 'Klubowicz'} dopisany do krzesełka w ${classKey} (Limit: ${cutoffMinutes} min)`,
        rule_applied: 'VALIDATION_PASSED',
        payload: { klient_id: currentUser.id, class_key: classKey, status: 'krzesełko', cutoff_minutes: cutoffMinutes }
      }]);

      setIsWaitlistModalOpen(false);
      showToast(`Dopisano do listy rezerwowej! System wypisze Cię automatycznie na ${cutoffLabel} przed startem, jeśli nie zwolni się miejsce.`);
      setSelectedClass(null);
      loadData();
    } finally {
      isSubmittingRef.current = false;
      setIsSubmittingBooking(false);
    }
  };

  const handleUpdateWaitlistCutoff = async (newCutoff: number) => {
    if (!selectedClass || !editWaitlistTarget) return;
    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const keys = getKeysVariants(selectedClass.id, selectedClass.displayDate, classYear);
    
    if (editWaitlistTarget.zapis_id) {
      await supabase.from('zapisy_zajec').update({ waitlist_cutoff_minutes: newCutoff }).eq('id', editWaitlistTarget.zapis_id);
    }
    const { error } = await supabase
      .from('zapisy_zajec')
      .update({ waitlist_cutoff_minutes: newCutoff })
      .in('class_key', keys)
      .eq('klient_id', editWaitlistTarget.klient_id || editWaitlistTarget.id);

    if (error) { 
      showToast(`Nie udało się zaktualizować czasu wypisu: ${error.message}`, 'error'); 
      return; 
    }

    const cutoffLabel = newCutoff >= 60 ? `${newCutoff / 60}h` : `${newCutoff} min`;
    showToast(`Zaktualizowano czas wypisu z listy rezerwowej na: ${cutoffLabel} przed startem.`);
    setIsEditWaitlistModalOpen(false);
    setEditWaitlistTarget(null);
    await loadData();
  };

  // SAMODZIELNY WYPIS KLUBOWICZA
  const handleKlubowiczWypiszSie = async () => {
    if (!currentUser || !selectedClass) return;
    
    const classKey = `${selectedClass.id}_${selectedClass.displayDate}`;
    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const keysToDelete = getKeysVariants(selectedClass.id, selectedClass.displayDate, classYear);
    const aktualni = zapisyNaZajecia[classKey] || [];
    const myEntry = aktualni.find((u: any) => String(u.klient_id || u.id) === String(currentUser.id));
    const isOnWaitlist = myEntry?.status === 'krzesełko';

    if (!isOnWaitlist) {
      const deadlineInfo = getCancelDeadlineInfo(selectedClass, selectedClass.displayDate);
      if (deadlineInfo && !deadlineInfo.canCancel) {
        showToast(deadlineInfo.label, 'error');
        return;
      }
    }

    const confirmPrompt = isOnWaitlist 
      ? "Czy na pewno chcesz wypisać się z listy rezerwowej (krzesełka) tych zajęć?"
      : "Czy na pewno chcesz wypisać się z tych zajęć?";

    if (!confirm(confirmPrompt)) return;

    setZapisyNaZajecia(prev => {
      const updated = { ...prev };
      keysToDelete.forEach(vk => {
        if (updated[vk]) {
          updated[vk] = updated[vk].filter(item => String(item.klient_id || item.id) !== String(currentUser.id));
        }
      });
      return updated;
    });

    let updatedNadchodzace = currentUser.zapisyNadchodzace || [];
    if (typeof updatedNadchodzace === 'string') {
      try { updatedNadchodzace = JSON.parse(updatedNadchodzace); } catch(e) {}
    }
    const [dStr, mStr] = selectedClass.displayDate.split('/');
    const filteredNadchodzace = updatedNadchodzace.filter((z: any) => {
      const zData = z.data || '';
      return !(zData.includes(selectedClass.displayDate) || zData.includes(`${classYear}-${mStr.padStart(2, '0')}-${dStr.padStart(2, '0')}`));
    });

    const karnetyPrzed = [...(currentUser.karnetyKlubowicza || [])];
    const passIndex = karnetyPrzed.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
    const bezWejscia = !!dostepObejmujeZajecia(currentUser, selectedClass.title, selectedClass.isoDate || `${classYear}-${mStr.padStart(2, '0')}-${dStr.padStart(2, '0')}`);
    let zwrocono = passIndex !== -1 && !bezWejscia;

    // wypis i zwrot wejścia robi baza (zapis_wypisz); gdy funkcji jeszcze nie ma – po staremu
    const wypis = await wypiszZZajecPrzezBaze(supabase, currentUser.id, keysToDelete, myEntry?.zapis_id, !bezWejscia, karnetyPrzed, passIndex);
    if (wypis) {
      if (!wypis.ok) {
        showToast(`Nie udało się wypisać z zajęć: ${wypis.powod || 'błąd'}`, 'error');
        loadData();
        return;
      }
      zwrocono = !!wypis.zwrocono;
      await supabase.from('klienci').update({ zapisyNadchodzace: filteredNadchodzace }).eq('id', currentUser.id);
    } else {
      if (myEntry?.zapis_id) {
        await supabase.from('zapisy_zajec').delete().eq('id', myEntry.zapis_id);
      }
      const { error } = await supabase
        .from('zapisy_zajec')
        .delete()
        .in('class_key', keysToDelete)
        .eq('klient_id', currentUser.id);

      if (error) { 
        showToast(`Nie udało się wypisać z zajęć: ${error.message}`, 'error'); 
        loadData();
        return; 
      }

      const updatedKarnety = [...karnetyPrzed];
      if (passIndex !== -1 && !bezWejscia) {
        const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10) || 0;
        updatedKarnety[passIndex] = {
          ...updatedKarnety[passIndex],
          pozostaloWejsc: currentRemaining + 1,
          zeroEntriesGraceUntil: null,
          statusTekst: updatedKarnety[passIndex].waznyDo ? `Ważny do: ${updatedKarnety[passIndex].waznyDo}` : 'Aktywny'
        };
      }

      await supabase.from('klienci').update({ 
        karnetyKlubowicza: updatedKarnety,
        zapisyNadchodzace: filteredNadchodzace
      }).eq('id', currentUser.id);
    }

    const classDateObj = new Date(classYear, parseInt(mStr) - 1, parseInt(dStr));
    const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
    const dayOfWeekName = dayNames[classDateObj.getDay()];
    const formattedFullDate = `${dayOfWeekName}, ${dStr}.${mStr}.${classYear}`;
    const durationText = calculateDuration(selectedClass.start, selectedClass.end);

    await supabase.from('transakcje').insert([
      { 
        klient_id: currentUser.id, 
        typ_operacji: 'zajecia_wypis', 
        class_key: classKey, 
        opis: `${currentUser.firstName || 'Klubowicz'} ${currentUser.lastName || ''} - Samodzielne wypisanie z ${isOnWaitlist ? 'listy rezerwowej (krzesełka)' : 'zajęć'}: ${selectedClass.title} (${formattedFullDate} ${selectedClass.start}-${selectedClass.end || ''}, ${durationText}). ${bezWejscia ? 'Bez zwrotu wejścia (dostęp dodatkowy).' : zwrocono ? 'Zwrócono 1 wejście.' : 'Bez zwrotu wejścia.'}` 
      },
      { 
        klient_id: currentUser.id, 
        typ_operacji: 'zajecia_wypis', 
        class_key: `${selectedClass.id}_${classYear}-${mStr.padStart(2, '0')}-${dStr.padStart(2, '0')}`, 
        opis: `Auto-blokada ponownego zapisu (${selectedClass.title} ${selectedClass.displayDate})` 
      }
    ]);

    await supabase.from('booking_logs').insert([{
      action_type: isOnWaitlist ? 'WAITLIST_CANCEL_SUCCESS' : 'CANCEL_SUCCESS',
      status: 'SUCCESS',
      reason: `${currentUser.firstName || 'Klubowicz'} wypisał się z ${isOnWaitlist ? 'krzesełka' : 'zajęć'} w ${classKey}`,
      rule_applied: 'USER_CANCEL',
      payload: { klient_id: currentUser.id, class_key: classKey, was_waitlist: isOnWaitlist }
    }]);

    const pozostaliUczestnicy = aktualni.filter((u: any) => String(u.klient_id || u.id) !== String(currentUser.id));
    
    const autoCancelled = await checkAndTriggerImmediateAutoCancel(
      selectedClass,
      selectedClass.displayDate,
      pozostaliUczestnicy
    );

    if (!autoCancelled && !isOnWaitlist) {
      await promoteWaitlistMember(selectedClass, selectedClass.displayDate, aktualni, currentUser.id);
    }

    showToast(isOnWaitlist ? "Wypisano z listy rezerwowej. Wejście zostało zwrócone." : "Zostałeś pomyślnie wypisany z zajęć.");
    setSelectedClass(null);
    loadData();
  };

  // WYPISANIE KLUBOWICZA Z LISTY AKTYWNYCH ZAPISÓW
  const handleWypiszZListyAktywnych = async (classKey: string, title: string, startStr: string, fullDateObj: Date) => {
    const now = new Date();
    const [sh = '00', sm = '00'] = (startStr || '00:00').split(':');
    const classStartDateTime = new Date(fullDateObj.getFullYear(), fullDateObj.getMonth(), fullDateObj.getDate(), parseInt(sh), parseInt(sm), 0);

    if (classStartDateTime.getTime() < now.getTime()) {
      showToast("Czas na wypisanie minął (Zajęcia historyczne).", 'info');
      return;
    }
    if (!currentUser) return;
    
    const aktualni = zapisyNaZajecia[classKey] || [];
    const myEntry = aktualni.find((u: any) => String(u.klient_id || u.id) === String(currentUser.id));
    const isOnWaitlist = myEntry?.status === 'krzesełko';

    const cancelDeadlineMinutes = bookingRules.cancel_deadline_per_class?.[title] !== undefined
      ? Number(bookingRules.cancel_deadline_per_class[title])
      : Number(bookingRules.cancel_deadline_minutes ?? 90);
    const diffMinutes = (classStartDateTime.getTime() - now.getTime()) / (1000 * 60);

    if (!isOnWaitlist && diffMinutes < cancelDeadlineMinutes && diffMinutes > 0) {
      showToast(`Nie możesz się wypisać! Minimalny czas na bezpłatny wypis z tych zajęć wynosi ${cancelDeadlineMinutes} minut przed startem.`, 'error');
      return;
    }

    const confirmText = isOnWaitlist 
      ? `Czy na pewno chcesz wypisać się z listy rezerwowej zajęć: ${title}?`
      : `Czy na pewno chcesz wypisać się z zajęć: ${title}?`;

    if (!confirm(confirmText)) return;

    const lastUnderscore = classKey.lastIndexOf('_');
    const classId = lastUnderscore !== -1 ? classKey.substring(0, lastUnderscore) : classKey;
    const dateStr = lastUnderscore !== -1 ? classKey.substring(lastUnderscore + 1) : '';
    const keysToDelete = getKeysVariants(classId, dateStr, fullDateObj.getFullYear());

    let updatedNadchodzace = currentUser.zapisyNadchodzace || [];
    if (typeof updatedNadchodzace === 'string') {
      try { updatedNadchodzace = JSON.parse(updatedNadchodzace); } catch(e) {}
    }
    const dayStr = String(fullDateObj.getDate()).padStart(2, '0');
    const monthStr = String(fullDateObj.getMonth() + 1).padStart(2, '0');
    const yearStr = String(fullDateObj.getFullYear());
    const filteredNadchodzace = updatedNadchodzace.filter((z: any) => {
      const zData = z.data || '';
      return !(zData.includes(`${dayStr}/${monthStr}`) || zData.includes(`${yearStr}-${monthStr}-${dayStr}`));
    });

    const karnetyPrzed = [...(currentUser.karnetyKlubowicza || [])];
    const passIndex = karnetyPrzed.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
    const bezWejscia = !!dostepObejmujeZajecia(currentUser, title, `${yearStr}-${monthStr}-${dayStr}`);
    let zwrocono = passIndex !== -1 && !bezWejscia;

    // wypis i zwrot wejścia robi baza (zapis_wypisz); gdy funkcji jeszcze nie ma – po staremu
    const wypis = await wypiszZZajecPrzezBaze(supabase, currentUser.id, keysToDelete, myEntry?.zapis_id, !bezWejscia, karnetyPrzed, passIndex);
    if (wypis) {
      if (!wypis.ok) {
        showToast(`Nie udało się wypisać z zajęć: ${wypis.powod || 'błąd'}`, 'error');
        return;
      }
      zwrocono = !!wypis.zwrocono;
      await supabase.from('klienci').update({ zapisyNadchodzace: filteredNadchodzace }).eq('id', currentUser.id);
    } else {
      if (myEntry?.zapis_id) {
        await supabase.from('zapisy_zajec').delete().eq('id', myEntry.zapis_id);
      }
      const { error } = await supabase
        .from('zapisy_zajec')
        .delete()
        .in('class_key', keysToDelete)
        .eq('klient_id', currentUser.id);

      if (error) { 
        showToast(`Nie udało się wypisać z zajęć: ${error.message}`, 'error'); 
        return; 
      }

      const updatedKarnety = [...karnetyPrzed];
      if (passIndex !== -1 && !bezWejscia) {
        const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10) || 0;
        updatedKarnety[passIndex] = {
          ...updatedKarnety[passIndex],
          pozostaloWejsc: currentRemaining + 1,
          zeroEntriesGraceUntil: null,
          statusTekst: updatedKarnety[passIndex].waznyDo ? `Ważny do: ${updatedKarnety[passIndex].waznyDo}` : 'Aktywny'
        };
      }

      await supabase.from('klienci').update({ 
        karnetyKlubowicza: updatedKarnety,
        zapisyNadchodzace: filteredNadchodzace
      }).eq('id', currentUser.id);
    }

    const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
    const dayName = dayNames[fullDateObj.getDay()];
    const formattedFullDate = `${dayName}, ${dayStr}.${monthStr}.${yearStr}`;

    await supabase.from('transakcje').insert([
      { 
        klient_id: currentUser.id, 
        typ_operacji: 'zajecia_wypis', 
        class_key: classKey, 
        opis: `${currentUser.firstName || 'Klubowicz'} ${currentUser.lastName || ''} - Samodzielne wypisanie z ${isOnWaitlist ? 'listy rezerwowej' : 'zajęć'}: ${title} (${formattedFullDate} ${startStr}). ${bezWejscia ? 'Bez zwrotu wejścia (dostęp dodatkowy).' : zwrocono ? 'Zwrócono 1 wejście.' : 'Bez zwrotu wejścia.'}` 
      },
      { 
        klient_id: currentUser.id, 
        typ_operacji: 'zajecia_wypis', 
        class_key: `${classId}_${yearStr}-${monthStr}-${dayStr}`, 
        opis: `Auto-blokada ponownego zapisu (${title})` 
      }
    ]);
    
    const classInfo = findClassDetails(classId, dateStr);
    const limitZajec = classInfo?.limit || 12;

    const pozostaliUczestnicy = aktualni.filter((u: any) => String(u.klient_id || u.id) !== String(currentUser.id));

    const autoCancelled = await checkAndTriggerImmediateAutoCancel(
      classInfo || { id: classId, title, start: startStr, limit: limitZajec },
      dateStr,
      pozostaliUczestnicy
    );

    if (!autoCancelled && !isOnWaitlist) {
      await promoteWaitlistMember(
        classInfo || { id: classId, title, start: startStr, limit: limitZajec },
        dateStr,
        aktualni,
        currentUser.id
      );
    }

    showToast(autoCancelled 
      ? "Wypisano z zajęć. Trening został automatycznie odwołany z powodu zbyt małej liczby osób (zwrócono wejścia)." 
      : isOnWaitlist
      ? "Wypisano z listy rezerwowej. Wejście zostało zwrócone."
      : "Zostałeś pomyślnie wypisany z zajęć i odzyskałeś wejście."
    );
    await loadData();
  };

  const handleZapiszKlientaDoZajec = async (klient: any) => {
    if (!selectedClass) return;
    if (selectedClass.isOdwołane || selectedClass.isUsunięte) { 
      showToast("Nie można zapisać na odwołane lub usunięte zajęcia!", 'error'); 
      return; 
    }

    if (isSubmittingRef.current || isSubmittingBooking) return;
    isSubmittingRef.current = true;
    setIsSubmittingBooking(true);
    
    try {
      const dzisiajData = todayStr;
      const clientBanDate = klient.blokadaDo || klient.blokada_do;
      const isClientBlocked = clientBanDate && String(clientBanDate) >= dzisiajData;
      const isPassBlocked = (klient.karnetyKlubowicza || []).some((k: any) => k.blokadaDo && String(k.blokadaDo) >= dzisiajData);
      
      if (isClientBlocked || isPassBlocked) { 
        showToast(`Nie można zapisać klienta! ${klient.powodBlokady || (isClientBlocked ? `Klient posiada aktywną blokadę konta do ${clientBanDate}.` : 'Klient posiada aktywną blokadę karnetu.')}`, 'error'); 
        return; 
      }

      const classKeyStr = `${selectedClass.id}_${selectedClass.displayDate}`;
      const lastUnderscore = classKeyStr.lastIndexOf('_');
      const dateStr = lastUnderscore !== -1 ? classKeyStr.substring(lastUnderscore + 1) : '';
      let d = 1, m = 1;
      if (dateStr.includes('/')) {
        [d, m] = dateStr.split('/').map(Number);
      } else if (dateStr.includes('-')) {
        const p = dateStr.split('-').map(Number);
        m = p[1];
        d = p[2];
      }
      const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
      const classDateObj = new Date(classYear, m - 1, d);
      const calcClassDateStr = selectedClass.isoDate || `${classDateObj.getFullYear()}-${String(classDateObj.getMonth() + 1).padStart(2, '0')}-${String(classDateObj.getDate()).padStart(2, '0')}`;

      const isPassSuspended = (klient.karnetyKlubowicza || []).some((k: any) => {
        if (k.zawieszonyOd) {
           const sOd = k.zawieszonyOd;
           const sDo = k.zawieszonyDo || '9999-12-31';
           return calcClassDateStr >= sOd && calcClassDateStr <= sDo;
        }
        return false;
      });

      if (isPassSuspended) {
        showToast(`Karnet klienta jest zawieszony w dniu tych zajęć (${calcClassDateStr}).`, 'warning');
        return;
      }

      const hasAnyValidPassOnClassDate = (klient.karnetyKlubowicza || []).some((k: any) =>
        isPassValidForClassDate(k, calcClassDateStr, dzisiajData)
      );

      if (klient.karnetyKlubowicza && klient.karnetyKlubowicza.length > 0 && !hasAnyValidPassOnClassDate) {
        const futurePass = klient.karnetyKlubowicza.find((k: any) => {
          const pStart = getPassStartDate(k);
          return pStart && calcClassDateStr < pStart;
        });
        const warnDateMsg = futurePass
          ? `UWAGA: Karnet "${futurePass.nazwa}" klienta "${klient.firstName} ${klient.lastName}" zaczyna obowiązywać dopiero od ${getPassStartDate(futurePass)} (Zajęcia: ${calcClassDateStr}). Czy na pewno chcesz zapisać go mimo to jako zarządca?`
          : `UWAGA: Karnet klienta "${klient.firstName} ${klient.lastName}" wygasa przed terminem tych zajęć (Zajęcia: ${calcClassDateStr}). Czy na pewno chcesz zapisać go mimo to jako zarządca?`;

        if (!confirm(warnDateMsg)) {
          return;
        }
      }

      const passAllowsClass = (klient.karnetyKlubowicza || []).some((k: any) => {
        if (!isPassValidForClassDate(k, calcClassDateStr, dzisiajData)) return false;
        return checkPassAllowsClass(k, selectedClass.title, dostepneKarnety);
      });

      const dostepKlienta = dostepObejmujeZajecia(klient, selectedClass.title, calcClassDateStr);

      if (klient.karnetyKlubowicza && klient.karnetyKlubowicza.length > 0 && hasAnyValidPassOnClassDate && !passAllowsClass && !dostepKlienta) {
        const activeOnDateNames = klient.karnetyKlubowicza
          .filter((k: any) => isPassValidForClassDate(k, calcClassDateStr, dzisiajData))
          .map((k: any) => k.nazwa)
          .join(', ') || klient.pass || '';
        const warnMsg = `UWAGA: Aktywny w dniu ${calcClassDateStr} karnet klienta ("${activeOnDateNames}") nie obejmuje zajęć "${selectedClass.title}". Czy na pewno chcesz zapisać go mimo to jako administrator/trener?`;

        if (!confirm(warnMsg)) {
          return;
        }
      }

      const walletVal = parseFloat(String(klient.wallet || klient.Portfel || '0').replace(/[^0-9.-]+/g, "")) || 0;
      if (walletVal < 0) {
        if (!confirm(`UWAGA: Klubowicz ${klient.firstName} ${klient.lastName} posiada zadłużenie (${klient.wallet || klient.Portfel}). Zapisać mimo to?`)) return;
      } else {
        if (!confirm(`Czy na pewno chcesz zapisać klienta ${klient.firstName} ${klient.lastName} na zajęcia?`)) return;
      }

      const classKey = `${selectedClass.id}_${selectedClass.displayDate}`;
      const allVariantKeys = getKeysVariants(selectedClass.id, selectedClass.displayDate, classYear);

      const { data: liveDbSignups } = await supabase
        .from('zapisy_zajec')
        .select('id, status, klient_id')
        .in('class_key', allVariantKeys);

      const actualDbList = liveDbSignups || [];
      if (actualDbList.some(k => String(k.klient_id) === String(klient.id))) { 
        showToast("Ten klient jest już na liście tych zajęć!", 'info'); 
        return; 
      }
      
      let dailyLimit = bookingRules.max_daily_bookings !== null && bookingRules.max_daily_bookings !== undefined
        ? bookingRules.max_daily_bookings
        : Infinity;

      const activePassForClientOnDate = (klient.karnetyKlubowicza || []).find((k: any) =>
        isPassValidForClassDate(k, calcClassDateStr, dzisiajData) &&
        checkPassAllowsClass(k, selectedClass.title, dostepneKarnety)
      ) || (klient.karnetyKlubowicza || []).find((k: any) =>
        isPassValidForClassDate(k, calcClassDateStr, dzisiajData)
      ) || klient.karnetyKlubowicza?.[0];

      if (activePassForClientOnDate) {
        const passDef = dostepneKarnety.find((k: any) => k.nazwa === activePassForClientOnDate.nazwa);
        if (passDef) {
          let meta: any = {};
          try { meta = typeof passDef.inne_ustawienia === 'string' ? JSON.parse(passDef.inne_ustawienia) : (passDef.inne_ustawienia || {}); } catch(e) {}
          const typLimitu = meta.dziennyLimit || passDef.dziennyLimit;
          const iloscLimitu = meta.niestandardowyDziennyIlosc || passDef.niestandardowyDziennyIlosc;
          if (typLimitu === 'Niestandardowy') dailyLimit = Math.min(dailyLimit, parseInt(iloscLimitu, 10) || Infinity);
        }
      }

      let userSignupsOnThisDate = 0;
      const countedDayKeys = new Set<string>();
      Object.entries(zapisyNaZajecia).forEach(([cKey, uczestnicy]) => {
        if (cKey.includes(`_${selectedClass.displayDate}`) || cKey.endsWith(`_${selectedClass.displayDate}`)) {
          const lastUnderscore = cKey.lastIndexOf('_');
          const classId = lastUnderscore !== -1 ? cKey.substring(0, lastUnderscore) : cKey;
          const normalizedKey = `${classId}_${selectedClass.displayDate}`;
          if (!countedDayKeys.has(normalizedKey)) {
            if (Array.isArray(uczestnicy) && uczestnicy.some((u: any) => String(u.klient_id || u.id) === String(klient.id))) {
              userSignupsOnThisDate++;
              countedDayKeys.add(normalizedKey);
            }
          }
        }
      });

      if (userSignupsOnThisDate >= dailyLimit) { 
        showToast(`Nie można zapisać! Wykorzystano dzienny limit (${dailyLimit}).`, 'error'); 
        return; 
      }
      
      const limitZajec = selectedClass.limit || 12;
      const glownaLiveCount = actualDbList.filter((u: any) => u.status === 'zapisany').length;
      const statusZpisu = glownaLiveCount >= limitZajec ? 'krzesełko' : 'zapisany';

      const { data: insertedZapis, error } = await supabase.from('zapisy_zajec').insert([
        { class_key: classKey, klient_id: klient.id, status: statusZpisu, waitlist_cutoff_minutes: statusZpisu === 'krzesełko' ? 30 : null, obecny: false }
      ]).select('id').maybeSingle();
      
      if (error) { 
        showToast(`Nie udało się zapisać: ${error.message}`, 'error'); 
        return; 
      }

      let updatedKarnety = [...(klient.karnetyKlubowicza || [])];
      let passIndex = updatedKarnety.findIndex((k: any) =>
        isQuantityPass(k) &&
        k.pozostaloWejsc !== null &&
        k.pozostaloWejsc !== undefined &&
        parseInt(k.pozostaloWejsc, 10) > 0 &&
        isPassValidForClassDate(k, calcClassDateStr, dzisiajData) &&
        checkPassAllowsClass(k, selectedClass.title, dostepneKarnety)
      );
      if (passIndex === -1) {
        passIndex = updatedKarnety.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined && parseInt(k.pozostaloWejsc, 10) > 0);
      }
      if (dostepKlienta) passIndex = -1; // dostęp dodatkowy – bez wejścia

      if (passIndex !== -1) {
        const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10);
        if (!isNaN(currentRemaining) && currentRemaining > 0) {
          const nextRemaining = currentRemaining - 1;
          const passPriceNum = parseFloat(String(updatedKarnety[passIndex].cena || '0').replace(/[^0-9.-]/g, '')) || 0;
          const isLowPrice = passPriceNum <= 150;
          
          let graceDate = null;
          let statusText = updatedKarnety[passIndex].statusTekst;

          if (nextRemaining === 0) {
            if (isLowPrice) {
              graceDate = null;
              statusText = (updatedKarnety[passIndex].poczatkoweWejsc === 1 || (updatedKarnety[passIndex].nazwa || '').toLowerCase().includes('1 wejście') || (updatedKarnety[passIndex].nazwa || '').toLowerCase().includes('pojedyncz'))
                ? 'Wykorzystano wejście'
                : 'Wykorzystano wejścia';
            } else {
              graceDate = null;
              statusText = `Zarezerwowano wejścia (wygasa ${updatedKarnety[passIndex].waznyDo || todayDateOnly})`;
            }
          }

          updatedKarnety[passIndex] = {
            ...updatedKarnety[passIndex],
            pozostaloWejsc: nextRemaining,
            zeroEntriesGraceUntil: graceDate,
            statusTekst: statusText
          };
          await zuzyjWejscieZKarnetu(klient.id, updatedKarnety, passIndex, classKey);
        }
      }

      const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
      const dayOfWeekName = dayNames[classDateObj.getDay()];
      const formattedFullDate = `${dayOfWeekName}, ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${classDateObj.getFullYear()}`;
      const durationText = calculateDuration(selectedClass.start, selectedClass.end);
      const oblozenieStr = `${glownaLiveCount + (statusZpisu === 'zapisany' ? 1 : 0)}/${limitZajec}`;
      const statusLabel = statusZpisu === 'krzesełko' ? '🪑 Krzesełko (Lista rezerwowa)' : '✅ Lista główna';
      
      await supabase.from('transakcje').insert([{ 
        klient_id: klient.id, 
        typ_operacji: 'zajecia_zapis', 
        class_key: classKey, 
        opis: `${klient.firstName} ${klient.lastName} - Zapis na trening: ${selectedClass.title} (${formattedFullDate} ${selectedClass.start}-${selectedClass.end || ''}, ${durationText}). Status: ${statusLabel}. Obłożenie: ${oblozenieStr}${dostepKlienta ? ` (dostęp dodatkowy: ${dostepKlienta.nazwa} – bez wejścia)` : ''}` 
      }]);

      await sendPushNotification(klient.id, {
        title: `Zapisano na trening: ${selectedClass.title}`,
        body: `Zostałeś zapisany na trening "${selectedClass.title}" (${selectedClass.displayDate} ${selectedClass.start}) - ${statusZpisu === 'krzesełko' ? 'Lista rezerwowa' : 'Lista główna'}.`,
        url: '/'
      });

      setIsSearchingClient(false); 
      setSearchClientQuery(''); 
      await loadData();
      showToast(`Pomyślnie zapisano ${klient.firstName} ${klient.lastName}! (${statusZpisu === 'krzesełko' ? 'Krzesełko' : 'Lista główna'})`);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmittingBooking(false);
    }
  };

  const handlePotwierdzWypisanie = async () => {
    if (!selectedClass || !clientToUnregister) return;
    const classKey = `${selectedClass.id}_${selectedClass.displayDate}`;
    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const keysToDelete = getKeysVariants(selectedClass.id, selectedClass.displayDate, classYear);
    const aktualni = zapisyNaZajecia[classKey] || [];
    const myEntry = aktualni.find((u: any) => String(u.klient_id || u.id) === String(clientToUnregister.id));

    setZapisyNaZajecia(prev => {
      const updated = { ...prev };
      keysToDelete.forEach(k => {
        if (updated[k]) {
          updated[k] = updated[k].filter(item => String(item.klient_id || item.id) !== String(clientToUnregister.id));
        }
      });
      return updated;
    });

    if (myEntry?.zapis_id) {
      await supabase.from('zapisy_zajec').delete().eq('id', myEntry.zapis_id);
    }
    const { error } = await supabase
      .from('zapisy_zajec')
      .delete()
      .in('class_key', keysToDelete)
      .eq('klient_id', clientToUnregister.id);

    if (error) { 
      showToast(`Nie udało się wypisać: ${error.message}`, 'error'); 
      loadData();
      return; 
    }

    let zwrocicWejscie = false;
    // Zajęcia z dostępu dodatkowego nie zabrały wejścia – nie ma czego zwracać.
    const bezWejscia = !!dostepObejmujeZajecia(clientToUnregister, selectedClass.title, selectedClass.isoDate || dataZKluczaZajec(`x_${selectedClass.displayDate}`, classYear));
    if (appRole === 'admin' && !bezWejscia) {
      zwrocicWejscie = confirm("Czy zwrócić klubowiczowi wejście na karnet?");
    } else {
      zwrocicWejscie = false;
    }

    let updatedKarnety = [...(clientToUnregister.karnetyKlubowicza || [])];
    if (zwrocicWejscie) {
      const passIndex = updatedKarnety.findIndex((k: any) => isQuantityPass(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
      if (passIndex !== -1) {
        const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10) || 0;
        updatedKarnety[passIndex] = {
          ...updatedKarnety[passIndex],
          pozostaloWejsc: currentRemaining + 1,
          zeroEntriesGraceUntil: null,
          statusTekst: updatedKarnety[passIndex].waznyDo ? `Ważny do: ${updatedKarnety[passIndex].waznyDo}` : 'Aktywny'
        };
      }
    }

    let updatedNadchodzace = clientToUnregister.zapisyNadchodzace || [];
    if (typeof updatedNadchodzace === 'string') {
      try { updatedNadchodzace = JSON.parse(updatedNadchodzace); } catch(e) {}
    }
    const [dStr, mStr] = selectedClass.displayDate.split('/');
    const filteredNadchodzace = updatedNadchodzace.filter((z: any) => {
      const zData = z.data || '';
      return !(zData.includes(selectedClass.displayDate) || zData.includes(`${classYear}-${mStr.padStart(2, '0')}-${dStr.padStart(2, '0')}`));
    });

    await supabase.from('klienci').update({ 
      karnetyKlubowicza: updatedKarnety,
      zapisyNadchodzace: filteredNadchodzace
    }).eq('id', clientToUnregister.id);

    const classDateObj = new Date(classYear, parseInt(mStr) - 1, parseInt(dStr));
    const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
    const dayOfWeekName = dayNames[classDateObj.getDay()];
    const formattedFullDate = `${dayOfWeekName}, ${dStr}.${mStr}.${classYear}`;
    const durationText = calculateDuration(selectedClass.start, selectedClass.end);

    await supabase.from('transakcje').insert([
      { 
        klient_id: clientToUnregister.id, 
        typ_operacji: 'zajecia_wypis', 
        class_key: classKey, 
        opis: `${clientToUnregister.firstName} ${clientToUnregister.lastName} - Wypisanie z treningu przez ${appRole === 'trener' ? 'trenera' : 'klub'}: ${selectedClass.title} (${formattedFullDate} ${selectedClass.start}-${selectedClass.end || ''}, ${durationText}).${bezWejscia ? ' Bez zwrotu wejścia (dostęp dodatkowy).' : zwrocicWejscie ? ' Zwrócono 1 wejście.' : ' Wejście NIE zostało zwrócone.'}` 
      },
      { 
        klient_id: clientToUnregister.id, 
        typ_operacji: 'zajecia_wypis', 
        class_key: `${selectedClass.id}_${classYear}-${mStr.padStart(2, '0')}-${dStr.padStart(2, '0')}`, 
        opis: `Auto-blokada ponownego zapisu (${selectedClass.title} ${selectedClass.displayDate})` 
      }
    ]);
    
    const pozostaliUczestnicy = aktualni.filter((u: any) => String(u.klient_id || u.id) !== String(clientToUnregister.id));

    const autoCancelled = await checkAndTriggerImmediateAutoCancel(
      selectedClass,
      selectedClass.displayDate,
      pozostaliUczestnicy
    );

    if (!autoCancelled) {
      await promoteWaitlistMember(selectedClass, selectedClass.displayDate, aktualni, clientToUnregister.id);
    }

    if (blokadaZapisow) {
      const dni = parseInt(dlugoscBlokady) || 3;
      const dataWygaśnięcia = new Date();
      dataWygaśnięcia.setDate(dataWygaśnięcia.getDate() + dni);
      const dataStr = `${dataWygaśnięcia.getFullYear()}-${String(dataWygaśnięcia.getMonth() + 1).padStart(2, '0')}-${String(dataWygaśnięcia.getDate()).padStart(2, '0')}`;
      const powod = `Blokada zapisów na ${dni} dni po wypisaniu z treningu ${selectedClass.title} w dniu ${selectedClass.displayDate}.`;
      
      let updatedClientKarnety = (clientToUnregister.karnetyKlubowicza || []).map((k: any) => ({
        ...k,
        blokadaDo: dataStr,
        powodBlokady: powod
      }));

      await supabase.from('klienci').update({ blokadaDo: dataStr, powodBlokady: powod, karnetyKlubowicza: updatedClientKarnety }).eq('id', clientToUnregister.id);
      
      setKlienciList(prev => prev.map(c => c.id === clientToUnregister.id ? { ...c, blokadaDo: dataStr, powodBlokady: powod, karnetyKlubowicza: updatedClientKarnety } : c));
      if (currentUser && currentUser.id === clientToUnregister.id) {
        setCurrentUser((prev: any) => ({ ...prev, blokadaDo: dataStr, powodBlokady: powod, karnetyKlubowicza: updatedClientKarnety }));
      }
      
      await handleAutoWypiszPoZablokowaniu(clientToUnregister.id, clientToUnregister, powod, classKey);
    }
    setClientToUnregister(null); 
    setBlokadaZapisow(false); 
    await loadData();
    showToast(autoCancelled 
      ? "Wypisano klienta. Trening został automatycznie odwołany ze względu na brak minimalnej liczby uczestników." 
      : `Wypisano klienta z zajęć.${bezWejscia ? ' Dostęp dodatkowy – bez wejścia.' : !zwrocicWejscie ? ' Wejście nie zostało zwrócone.' : ''}`
    );
  };

  const handlePotwierdzNieobecnosc = async () => {
    if (!selectedClass || !clientToMarkAbsent) return;
    const classKey = `${selectedClass.id}_${selectedClass.displayDate}`;
    const classYear = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
    const keys = getKeysVariants(selectedClass.id, selectedClass.displayDate, classYear);
    const aktualni = zapisyNaZajecia[classKey] || [];
    const myEntry = aktualni.find((u: any) => String(u.klient_id || u.id) === String(clientToMarkAbsent.id));

    if (myEntry?.zapis_id) {
      await supabase.from('zapisy_zajec').update({ obecny: false, nieobecny: true }).eq('id', myEntry.zapis_id);
    }
    const { error } = await supabase.from('zapisy_zajec').update({ obecny: false, nieobecny: true }).in('class_key', keys).eq('klient_id', clientToMarkAbsent.id);
    if (error) { showToast(`Nie udało się oznaczyć: ${error.message}`, 'error'); return; }
    
    let d = 1, m = 1;
    if (selectedClass.displayDate.includes('/')) {
      [d, m] = selectedClass.displayDate.split('/').map(Number);
    } else if (selectedClass.displayDate.includes('-')) {
      const p = selectedClass.displayDate.split('-').map(Number);
      m = p[1]; d = p[2];
    }
    const classDateObj = new Date(classYear, m - 1, d);
    const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
    const dayOfWeekName = dayNames[classDateObj.getDay()];
    const formattedFullDate = `${dayOfWeekName}, ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${classYear}`;
    const durationText = calculateDuration(selectedClass.start, selectedClass.end);

    await supabase.from('transakcje').insert([{ 
      klient_id: clientToMarkAbsent.id, 
      typ_operacji: 'zajecia_wypis', 
      class_key: classKey, 
      opis: `${clientToMarkAbsent.firstName} ${clientToMarkAbsent.lastName} - Oznaczono jako NIEOBECNY na treningu: ${selectedClass.title} (${formattedFullDate} ${selectedClass.start}-${selectedClass.end || ''}, ${durationText}).` 
    }]);
    
    if (blokadaZapisow) {
      const dni = parseInt(dlugoscBlokady) || 3;
      const dataWygaśnięcia = new Date();
      dataWygaśnięcia.setDate(dataWygaśnięcia.getDate() + dni);
      const dataStr = `${dataWygaśnięcia.getFullYear()}-${String(dataWygaśnięcia.getMonth() + 1).padStart(2, '0')}-${String(dataWygaśnięcia.getDate()).padStart(2, '0')}`;
      const powod = `Blokada zapisów na ${dni} dni za brak obecności na treningu ${selectedClass.title} w dniu ${selectedClass.displayDate}.`;
      
      let updatedClientKarnety = (clientToMarkAbsent.karnetyKlubowicza || []).map((k: any) => ({
        ...k,
        blokadaDo: dataStr,
        powodBlokady: powod
      }));

      await supabase.from('klienci').update({ blokadaDo: dataStr, powodBlokady: powod, karnetyKlubowicza: updatedClientKarnety }).eq('id', clientToMarkAbsent.id);
      
      setKlienciList(prev => prev.map(c => c.id === clientToMarkAbsent.id ? { ...c, blokadaDo: dataStr, powodBlokady: powod, karnetyKlubowicza: updatedClientKarnety } : c));
      if (currentUser && currentUser.id === clientToMarkAbsent.id) {
        setCurrentUser((prev: any) => ({ ...prev, blokadaDo: dataStr, powodBlokady: powod, karnetyKlubowicza: updatedClientKarnety }));
      }
      
      await handleAutoWypiszPoZablokowaniu(clientToMarkAbsent.id, clientToMarkAbsent, powod, classKey);
    }
    setClientToMarkAbsent(null); 
    setBlokadaZapisow(false); 
    await loadData();
    showToast(`Oznaczono nieobecność dla ${clientToMarkAbsent.firstName} ${clientToMarkAbsent.lastName}.`);
  };

  const filteredClients = klienciList.filter(client => {
    const fullName = `${client.firstName || ''} ${client.lastName || ''}`.toLowerCase();
    const email = (client.email || '').toLowerCase();
    const query = clientSearch.toLowerCase();
    return fullName.includes(query) || email.includes(query);
  }).sort((a, b) => {
    const getEarliestExpirationDate = (client: any) => {
      let karnety = client.karnetyKlubowicza || [];
      if (karnety.length === 0) return '9999-12-31';
      let earliest = '9999-12-31';
      for (const k of karnety) { if (k.waznyDo && k.waznyDo < earliest) { earliest = k.waznyDo; } }
      return earliest;
    };
    return getEarliestExpirationDate(a).localeCompare(getEarliestExpirationDate(b));
  });

  const today = new Date();
  const currentMonday = getMonday(selectedWeekDate);
  const dashboardDays = Array.from({ length: 5 }).map((_, index) => {
    const dayDate = new Date(currentMonday);
    dayDate.setDate(currentMonday.getDate() + index);
    const dayNames = ['PONIEDZIAŁEK', 'WTOREK', 'ŚRODA', 'CZWARTEK', 'PIĄTEK'];
    const keys = ['pon', 'wt', 'sr', 'czw', 'pt'];
    const dayStr = String(dayDate.getDate()).padStart(2, '0');
    const monthStr = String(dayDate.getMonth() + 1).padStart(2, '0');
    return { 
      day: dayNames[index], 
      key: keys[index], 
      date: `${dayStr}/${monthStr}`, 
      isoDate: `${dayDate.getFullYear()}-${monthStr}-${dayStr}`, 
      fullDate: dayDate 
    };
  });

  let needsNewPass = false; let isPassExpiringSoon = false; let expiringMessage = "";
  let myUpcomingClasses: any[] = [];
  let prawdziweZapisyKlubowicza = 0;

  if (['klubowicz', 'trener'].includes(appRole) && currentUser) {
    const karnety = currentUser.karnetyKlubowicza || [];
    if (karnety.length === 0) { 
      needsNewPass = true; 
    } else {
      const todayDate = new Date(); 
      todayDate.setHours(0, 0, 0, 0);
      let hasAnyValid = false;
      for (const k of karnety) {
        let isValid = true; 
        let isExpiring = false; 
        let msg = "";

        if (isContractPass(k)) {
          isValid = true;
        } else {
          if (k.waznyDo) {
            const expDate = new Date(k.waznyDo); 
            expDate.setHours(0, 0, 0, 0);
            const diffDays = Math.ceil((expDate.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
            if (diffDays < 0) { 
              isValid = false; 
            } else if (diffDays <= 5) { 
              isExpiring = true; 
              msg = `Twój karnet "${k.nazwa}" kończy się za ${diffDays} ${diffDays === 1 ? 'dzień' : 'dni'}!`; 
            }
          }
          if (isQuantityPass(k) && k.pozostaloWejsc !== undefined && k.pozostaloWejsc !== null) {
            if (k.pozostaloWejsc <= 0) { 
              isValid = false; 
            } else if (k.pozostaloWejsc <= 2) { 
              isExpiring = true; 
              msg = `W karnecie "${k.nazwa}" ${k.pozostaloWejsc === 1 ? 'zostało tylko 1 wejście' : `zostały tylko ${k.pozostaloWejsc} wejścia`}!`; 
            }
          }
        }
        if (isValid) { 
          hasAnyValid = true; 
          if (isExpiring) { 
            isPassExpiringSoon = true; 
            expiringMessage = msg; 
          } 
        }
      }
      if (!hasAnyValid) { 
        needsNewPass = true; 
      }
    }

    prawdziweZapisyKlubowicza = getPrawdziweAktywneZapisy(currentUser.id);
    const now = new Date();
    Object.entries(zapisyNaZajecia).forEach(([classKey, uczestnicy]) => {
      const mojZapis = Array.isArray(uczestnicy) ? uczestnicy.find((u: any) => String(u.klient_id || u.id) === String(currentUser.id)) : null;
      if (mojZapis) {
        const lastUnderscore = classKey.lastIndexOf('_');
        const classId = lastUnderscore !== -1 ? classKey.substring(0, lastUnderscore) : classKey;
        const dateStr = lastUnderscore !== -1 ? classKey.substring(lastUnderscore + 1) : '';
        if (dateStr) {
          const classInfo = findClassDetails(classId, dateStr);

          if (classInfo) {
            if (appRole === 'klubowicz' && classInfo.isUsunięte) {
              // pomijamy
            } else {
              const [sh = '00', sm = '00'] = (classInfo.start || '00:00').split(':');
              const classStartDateTime = new Date(
                classInfo.targetDayDate.getFullYear(),
                classInfo.targetDayDate.getMonth(),
                classInfo.targetDayDate.getDate(),
                parseInt(sh),
                parseInt(sm),
                0
              );

              if (classStartDateTime >= now) {
                const progWorkout = getProgrammedWorkout(classInfo, classInfo.isoDateStr, classInfo.displayDateStr);
                const cancelInfo = getCancelDeadlineInfo(classInfo, classInfo.displayDateStr);

                if (!myUpcomingClasses.some((existing: any) => String(existing.id) === String(classInfo.id) && existing.isoDateStr === classInfo.isoDateStr)) {
                  myUpcomingClasses.push({
                    ...classInfo,
                    classKey,
                    displayDate: classInfo.displayDateStr,
                    isoDateStr: classInfo.isoDateStr,
                    fullDateObj: classInfo.targetDayDate,
                    signupStatus: mojZapis.status || 'zapisany',
                    isKrzeselko: mojZapis.status === 'krzesełko',
                    waitlistCutoffMinutes: mojZapis.waitlist_cutoff_minutes || 30,
                    programmedWorkout: progWorkout,
                    cancelInfo
                  });
                }
              }
            }
          }
        }
      }
    });
    myUpcomingClasses.sort((a, b) => {
       if (a.fullDateObj.getTime() !== b.fullDateObj.getTime()) return a.fullDateObj.getTime() - b.fullDateObj.getTime();
       return (a.start || "").localeCompare(b.start || "");
    });
  }

  const isCurrentUserBlocked = currentUser?.blokadaDo && currentUser.blokadaDo >= todayStr;
  const activePassBlocked = (currentUser?.karnetyKlubowicza || []).find((k: any) => k.blokadaDo && k.blokadaDo >= todayStr);
  const activePassSuspended = (currentUser?.karnetyKlubowicza || []).find((k: any) => isPassCurrentlySuspended(k, todayStr));

  const filteredOperationsList = wszystkieTransakcje.filter(t => {
    if (!t) return false;
    const tDate = t.created_at ? t.created_at.split('T')[0] : '';
    if (operationsDateRange.from && tDate < operationsDateRange.from) return false;
    if (operationsDateRange.to && tDate > operationsDateRange.to) return false;

    if (!operationsSearchQuery.trim()) return true;
    const q = operationsSearchQuery.toLowerCase();
    const opisText = (t.opis || '').toLowerCase();
    const opTypeText = (t.typ_operacji || '').toLowerCase();
    const clientObj = klienciList.find(c => c.id === t.klient_id);
    const clientName = clientObj ? `${clientObj.firstName || ''} ${clientObj.lastName || ''}`.toLowerCase() : '';
    const clientEmail = clientObj?.email ? clientObj.email.toLowerCase() : '';

    return opisText.includes(q) || opTypeText.includes(q) || clientName.includes(q) || clientEmail.includes(q);
  });

  const activeCountdownsSorted = [...countdownEvents]
    .filter((ev: any) => ev.data_wydarzenia && ev.data_wydarzenia >= todayStr)
    .sort((a: any, b: any) => String(a.data_wydarzenia).localeCompare(String(b.data_wydarzenia)));

  const visibleCountdownsList = showAllCountdowns
    ? activeCountdownsSorted
    : activeCountdownsSorted.slice(0, 2);

  const hasCountdownHeaderButtons = ['klubowicz', 'trener'].includes(appRole) || activeCountdownsSorted.length > 2;

  return (
    <div className="max-w-[1700px] mx-auto space-y-6 pb-24 font-sans antialiased text-slate-800 relative">
      {/* SYSTEM POWIADOMIEŃ TOAST */}
      {toastMessage && (
        <div
          className={`fixed bottom-6 right-6 z-[100] px-5 py-3.5 rounded-2xl shadow-2xl border flex items-center gap-3 transition-all duration-300 animate-in fade-in slide-in-from-bottom-5 ${
            toastMessage.type === 'success'
              ? 'bg-slate-900 text-emerald-300 border-emerald-500/50'
              : toastMessage.type === 'error'
              ? 'bg-slate-900 text-rose-300 border-rose-500/50'
              : toastMessage.type === 'warning'
              ? 'bg-slate-900 text-amber-300 border-amber-500/50'
              : 'bg-slate-900 text-sky-300 border-sky-500/50'
          }`}
        >
          <span className="text-lg">
            {toastMessage.type === 'success' && '✅'}
            {toastMessage.type === 'error' && '🚫'}
            {toastMessage.type === 'warning' && '⚠️'}
            {toastMessage.type === 'info' && 'ℹ️'}
          </span>
          <p className="text-xs font-bold tracking-wide text-white">{toastMessage.text}</p>
        </div>
      )}

      {/* OBECNOŚCI: ZAJĘCIA Z NIESPRAWDZONĄ OBECNOŚCIĄ (ADMIN – WSZYSTKIE, TRENER – SWOJE; OSTATNIE 14 DNI) */}
      {(appRole === 'admin' || appRole === 'trener') && niesprawdzoneObecnosci.length > 0 && (
        <section data-testid="obecnosci-niesprawdzone" className="bg-amber-50 border border-amber-300 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3 animate-in fade-in">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-amber-100 border border-amber-300 flex items-center justify-center text-xl shrink-0">📋</div>
            <div>
              <h2 className="text-sm sm:text-base font-black text-amber-950 uppercase tracking-wide">
                Nie sprawdzono obecności ({niesprawdzoneObecnosci.length})
              </h2>
              <p className="text-[11px] sm:text-xs text-amber-900/80 font-medium">
                Ostatnie 14 dni. Kliknij zajęcia i oznacz każdą osobę jako obecną lub nieobecną – wtedy zajęcia znikną z listy.
              </p>
            </div>
          </div>
          <div className="bg-white border border-amber-200 rounded-xl divide-y divide-amber-100 overflow-hidden">
            {niesprawdzoneObecnosci.map((z: any) => {
              const [zy, zm, zd] = String(z.data || '').split('-').map(Number);
              const dzien = zy ? ['nd', 'pon', 'wt', 'śr', 'czw', 'pt', 'sob'][new Date(zy, zm - 1, zd).getDay()] : '';
              return (
                <button
                  key={`${z.zajecia_id}_${z.data}`}
                  type="button"
                  data-testid="obecnosci-wiersz"
                  onClick={() => otworzZajeciaDoObecnosci(z)}
                  className="w-full text-left px-3 sm:px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 hover:bg-amber-50 transition-colors cursor-pointer"
                >
                  <span className="text-xs font-black text-slate-900 w-24 shrink-0">
                    {zd ? `${String(zd).padStart(2, '0')}.${String(zm).padStart(2, '0')} (${dzien})` : z.data}
                  </span>
                  <span className="text-xs font-bold text-slate-700 w-24 shrink-0">{z.start}{z.koniec ? `–${z.koniec}` : ''}</span>
                  <span className="text-xs font-bold text-slate-900 flex-1 min-w-[8rem] truncate">{z.tytul}</span>
                  {appRole === 'admin' && (
                    <span className="text-[11px] font-semibold text-slate-500 w-36 truncate">{z.trener}</span>
                  )}
                  <span className="text-[11px] font-black text-amber-800 bg-amber-100 border border-amber-200 rounded-md px-2 py-0.5 shrink-0">
                    oznaczono {z.oznaczonych}/{z.zapisanych}
                  </span>
                  <span className="text-[11px] font-black text-sky-700 shrink-0">Sprawdź →</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* ZAWODY ZAWODNIKA HYROX (odliczanie do najbliższych; tylko zawodnik z dostępem HYROX) */}
      <OdliczanieZawodow supabase={supabase} klientId={currentUser?.id} />

      {/* SEKCJA: ZEGAR ODLICZAJĄCY DO WYDARZEŃ (KOMPAKTOWY PASEK NA GÓRZE - W NATURALNYM UKŁADZIE STRONY) */}
      {(activeCountdownsSorted.length > 0 || ['klubowicz', 'trener'].includes(appRole)) && (
        <section className="bg-gradient-to-r from-slate-900 via-sky-950 to-slate-900 border border-sky-800/70 rounded-2xl px-4 py-3 shadow-sm text-white">
          {hasCountdownHeaderButtons && (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                {['klubowicz', 'trener'].includes(appRole) && (
                  <button
                    type="button"
                    onClick={() => {
                      setCountdownTitleInput('');
                      setCountdownDateInput(todayStr);
                      setIsCountdownModalOpen(true);
                    }}
                    className="bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-[10px] sm:text-[11px] px-3 py-1 rounded-xl uppercase tracking-wider transition-colors cursor-pointer shadow-xs flex items-center gap-1"
                  >
                    <span>+</span>
                    <span>Dodaj wydarzenie</span>
                  </button>
                )}

                {activeCountdownsSorted.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setShowAllCountdowns(!showAllCountdowns)}
                    className="bg-white/10 hover:bg-white/20 text-sky-100 border border-white/15 font-bold text-[10px] sm:text-[11px] px-2.5 py-1 rounded-xl uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    {showAllCountdowns ? 'Zwiń ⌃' : `Wszystkie (${activeCountdownsSorted.length}) ⌄`}
                  </button>
                )}
              </div>
            </div>
          )}

          {visibleCountdownsList.length > 0 ? (
            <div className={`${hasCountdownHeaderButtons ? 'mt-2.5 ' : ''}space-y-1.5`}>
              {visibleCountdownsList.map((ev: any) => {
                const daysLeft = getDaysUntilEvent(ev.data_wydarzenia, todayStr);
                const [ey, em, ed] = String(ev.data_wydarzenia).split('-');
                const formattedEvDate = `${ed}.${em}.${ey}`;
                const canDeleteThis = appRole === 'admin' || !ev.is_global;

                return (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between gap-2 bg-white/[0.07] border border-white/10 rounded-xl px-3 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span
                        className={`shrink-0 text-[10px] font-black px-2 py-0.5 rounded-md uppercase tracking-wider ${
                          ev.is_global
                            ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                            : 'bg-amber-400/20 text-amber-200 border border-amber-400/40'
                        }`}
                      >
                        {ev.is_global ? 'KLUB' : 'MOJE'}
                      </span>
                      <span className="font-black text-xs sm:text-sm text-white truncate">
                        {ev.tytul}
                      </span>
                      <span className="text-[11px] font-mono text-slate-300 shrink-0 hidden sm:inline">
                        ({formattedEvDate})
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] font-mono text-slate-300 sm:hidden">
                        {ed}.{em}
                      </span>

                      <span
                        className={`px-2.5 py-1 rounded-lg text-[10px] sm:text-xs font-black uppercase tracking-wider shadow-xs ${
                          daysLeft <= 0
                            ? 'bg-emerald-400 text-slate-950'
                            : daysLeft === 1
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-white text-slate-950'
                        }`}
                      >
                        {daysLeft <= 0
                          ? '🔥 DZISIAJ!'
                          : daysLeft === 1
                          ? '⚡ JUTRO'
                          : `ZA ${daysLeft} DNI`}
                      </span>

                      {canDeleteThis && (
                        confirmDeleteCountdownId === ev.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteCountdownEvent(ev)}
                              className="bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-black px-2 py-1 rounded-lg cursor-pointer"
                            >
                              Usuń
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCountdownId(null)}
                              className="bg-white/15 hover:bg-white/25 text-slate-200 text-[10px] font-bold px-1.5 py-1 rounded-lg cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCountdownId(ev.id)}
                            className="text-slate-400 hover:text-rose-300 text-xs px-1.5 py-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                            title="Usuń wydarzenie"
                          >
                            🗑️
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="mt-1.5 text-[11px] text-sky-200/80">
              Brak zaplanowanych wydarzeń. Dodaj własne odliczanie (np. zawody, wyjazd lub cel treningowy).
            </div>
          )}
        </section>
      )}

      {/* SEKCJA: OGŁOSZENIA SPERSONALIZOWANE */}
      {['klubowicz', 'trener'].includes(appRole) && ogloszeniaList.length > 0 && (
        <div className="space-y-3">
          {ogloszeniaList.map((ogloszenie: any) => (
            <div
              key={ogloszenie.id}
              className="bg-gradient-to-r from-sky-950 via-slate-900 to-slate-950 text-white rounded-3xl p-5 sm:p-6 shadow-md border border-sky-800/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-in fade-in zoom-in-95"
            >
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-2xl bg-sky-800/40 border border-sky-700/60 flex items-center justify-center text-2xl shrink-0 shadow-inner">
                  📢
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="bg-amber-400 text-slate-950 text-[10px] font-black px-2.5 py-0.5 rounded-md uppercase tracking-wider shadow-sm">
                      Ogłoszenie
                    </span>
                    {ogloszenie.target && ogloszenie.target !== 'Wszystkich' && (
                      <span className="bg-sky-900/80 text-sky-200 text-[10px] font-bold px-2.5 py-0.5 rounded-md border border-sky-700/80">
                        Dotyczy: {ogloszenie.target}
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm font-medium text-slate-100 whitespace-pre-wrap leading-relaxed">
                    {ogloszenie.content}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* BANNER 1: BLOKADA KONTA KLUBOWICZA */}
      {['klubowicz', 'trener'].includes(appRole) && currentUser && isCurrentUserBlocked && (
        <div className="bg-rose-100 border border-rose-300 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm animate-in fade-in zoom-in-95">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-rose-50 rounded-full flex items-center justify-center shrink-0 border border-rose-200">
              <span className="text-2xl">🚫</span>
            </div>
            <div>
              <h3 className="font-black text-rose-950 text-sm sm:text-base uppercase tracking-wider">
                {currentUser.powodBlokady?.toLowerCase().includes('umow') || currentUser.powodBlokady?.toLowerCase().includes('wpłaty')
                  ? 'Zablokowano ze względu na brak płatności za umowę 12M'
                  : 'Konto zablokowane!'}
              </h3>
              <p className="text-xs text-rose-800 font-medium mt-0.5">
                {currentUser.powodBlokady || `Posiadasz aktywną blokadę zapisów na zajęcia do ${currentUser.blokadaDo}.`}
              </p>
            </div>
          </div>
          <span className="bg-rose-600 text-white font-black px-4 py-2 rounded-xl text-xs uppercase tracking-wider shrink-0">
            Blokada do: {currentUser.blokadaDo}
          </span>
        </div>
      )}

      {/* BANNER 2: ZABLOKOWANY KARNET */}
      {['klubowicz', 'trener'].includes(appRole) && currentUser && activePassBlocked && !isCurrentUserBlocked && (
        <div className="bg-rose-100 border border-rose-300 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm animate-in fade-in zoom-in-95">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-rose-50 rounded-full flex items-center justify-center shrink-0 border border-rose-200">
              <span className="text-2xl">🔒</span>
            </div>
            <div>
              <h3 className="font-black text-rose-950 text-sm sm:text-base uppercase tracking-wider">
                {activePassBlocked.powodBlokady?.toLowerCase().includes('umow') || activePassBlocked.powodBlokady?.toLowerCase().includes('wpłaty') || isContractPass(activePassBlocked)
                  ? 'Zablokowano ze względu na brak płatności za umowę 12M'
                  : 'Twój karnet został zablokowany!'}
              </h3>
              <p className="text-xs text-rose-800 font-medium mt-0.5">
                {activePassBlocked.powodBlokady || `Karnet "${activePassBlocked.nazwa}" jest zablokowany w okresie ${activePassBlocked.blokadaOd ? `od ${activePassBlocked.blokadaOd} ` : ''}do ${activePassBlocked.blokadaDo}.`}
              </p>
            </div>
          </div>
          <span className="bg-rose-600 text-white font-black px-4 py-2 rounded-xl text-xs uppercase tracking-wider shrink-0">
            Blokada do: {activePassBlocked.blokadaDo}
          </span>
        </div>
      )}

      {/* BANNER 3: ZAWIESZONY KARNET */}
      {['klubowicz', 'trener'].includes(appRole) && currentUser && activePassSuspended && (
        <div className="bg-amber-100 border border-amber-300 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm animate-in fade-in zoom-in-95">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-amber-50 rounded-full flex items-center justify-center shrink-0 border border-amber-200">
              <span className="text-2xl">⏸️</span>
            </div>
            <div>
              <h3 className="font-black text-amber-950 text-sm sm:text-base uppercase tracking-wider">Twój karnet jest zawieszony</h3>
              <p className="text-xs text-amber-800 font-medium mt-0.5">
                Karnet "{activePassSuspended.nazwa}" został zawieszony od dnia {activePassSuspended.zawieszonyOd} {activePassSuspended.zawieszonyDo ? `(planowo do ${activePassSuspended.zawieszonyDo})` : ''}. Ważność zostanie doliczona po odwieszeniu.
              </p>
            </div>
          </div>
          <span className="bg-amber-600 text-white font-black px-4 py-2 rounded-xl text-xs uppercase tracking-wider shrink-0">
            Zawieszony
          </span>
        </div>
      )}

      {/* BANNER 4: ZADŁUŻENIE W PORTFELU */}
      {['klubowicz', 'trener'].includes(appRole) && currentUser && (() => {
        const walletVal = parseFloat(String(currentUser.wallet || currentUser.Portfel || '0').replace(/[^0-9.-]+/g, "")) || 0;
        if (walletVal < 0) {
          return (
            <div className="bg-rose-100 border border-rose-300 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm animate-in fade-in zoom-in-95">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-rose-50 rounded-full flex items-center justify-center shrink-0 border border-rose-200">
                  <span className="text-2xl">💸</span>
                </div>
                <div>
                  <h3 className="font-black text-rose-950 text-sm sm:text-base uppercase tracking-wider">Zadłużenie na koncie!</h3>
                  <p className="text-xs text-rose-800 font-medium mt-0.5">Twój portfel wykazuje saldo ujemne ({currentUser.wallet || currentUser.Portfel}). Masz zablokowaną możliwość zapisów na zajęcia do czasu uregulowania należności.</p>
                </div>
              </div>
              <Link
                href="/portfel"
                className="w-full sm:w-auto bg-rose-600 hover:bg-rose-700 text-white font-black px-6 py-3 rounded-xl text-xs uppercase tracking-wider shadow-sm transition-colors cursor-pointer shrink-0 text-center"
              >
                Przejdź do portfela
              </Link>
            </div>
          );
        }
        return null;
      })()}
      {/* BANNER 5: BRAK KARNETU */}
      {appRole === 'klubowicz' && needsNewPass && (
        <div className="bg-amber-100 border border-amber-300 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm animate-in fade-in zoom-in-95">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-amber-50 rounded-full flex items-center justify-center shrink-0 border border-amber-200">
              <span className="text-2xl">🎟️</span>
            </div>
            <div>
              <h3 className="font-black text-amber-950 text-sm sm:text-base uppercase tracking-wider">Nie masz aktywnego karnetu!</h3>
              <p className="text-xs text-amber-800 font-medium mt-0.5">Aby w pełni korzystać z klubu i zapisywać się na zajęcia, wybierz swój karnet.</p>
            </div>
          </div>
          <Link
            href="/karnet"
            className="w-full sm:w-auto bg-amber-600 hover:bg-amber-700 text-white font-black px-6 py-3 rounded-xl text-xs uppercase tracking-wider shadow-sm transition-colors cursor-pointer shrink-0 text-center"
          >
            Kup karnet
          </Link>
        </div>
      )}

      {/* BANNER 6: KOŃCZĄCY SIĘ KARNET STANDARDOWY */}
      {appRole === 'klubowicz' && !needsNewPass && isPassExpiringSoon && (
        <div className="bg-rose-100 border border-rose-300 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm animate-in fade-in zoom-in-95">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-rose-50 rounded-full flex items-center justify-center shrink-0 border border-rose-200">
              <span className="text-2xl">⚠️</span>
            </div>
            <div>
              <h3 className="font-black text-rose-950 text-sm sm:text-base uppercase tracking-wider">Kończy się twój karnet!</h3>
              <p className="text-xs text-rose-800 font-medium mt-0.5">{expiringMessage}</p>
            </div>
          </div>
          <Link
            href="/karnet"
            className="w-full sm:w-auto bg-rose-600 hover:bg-rose-700 text-white font-black px-6 py-3 rounded-xl text-xs uppercase tracking-wider shadow-sm transition-colors cursor-pointer shrink-0 text-center"
          >
            Kup nowy / Przedłuż
          </Link>
        </div>
      )}

      {/* WIDOK DLA KLUBOWICZA I TRENERA: TWOJE ZAPISY I KARNETY */}
      {['klubowicz', 'trener'].includes(appRole) && currentUser && (
        <div className="space-y-10 animate-in fade-in zoom-in-95">
          
          {/* SEKCJA: TWOJE AKTYWNE ZAPISY */}
          <section className="space-y-4">
            <h2 className="text-[13px] font-medium text-slate-500 uppercase tracking-wider pl-1">Twoje aktywne zapisy</h2>
            <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
              
              {myUpcomingClasses.length > 0 && (
                <div className="hidden sm:flex justify-between px-5 py-3 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider bg-white">
                  <div className="w-[30%]">Data</div>
                  <div className="w-[45%]">Zajęcia i plan</div>
                  <div className="w-[25%] text-right pr-2">Status wypisu</div>
                </div>
              )}
              
              <div className="divide-y divide-slate-100">
                {myUpcomingClasses.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 font-medium">
                    Nie masz aktualnie żadnych aktywnych zapisów na zajęcia.
                  </div>
                ) : (
                  (showAllMyClasses ? myUpcomingClasses : myUpcomingClasses.slice(0, 3)).map((cls, idx) => {
                    const cancelInfo = cls.cancelInfo || getCancelDeadlineInfo(cls, cls.displayDate);

                    return (
                      <div key={idx} className="flex items-center justify-between p-4 sm:px-5 sm:py-4 hover:bg-slate-50 transition-colors bg-white gap-2 sm:gap-4">
                        
                        <div className="shrink-0 min-w-[95px] sm:min-w-[130px] pr-1">
                          <div className="text-[10px] font-black text-sky-700 uppercase tracking-wider mb-0.5">
                            {['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'][cls.fullDateObj.getDay()]}
                          </div>
                          <div className="text-[12px] sm:text-[13px] font-bold text-slate-800 font-mono">
                            {`${String(cls.fullDateObj.getDate()).padStart(2, '0')}.${String(cls.fullDateObj.getMonth() + 1).padStart(2, '0')}.${String(cls.fullDateObj.getFullYear()).slice(-2)}`}
                          </div>
                          <div className="text-[10px] sm:text-[12px] text-slate-500 mt-0.5">
                            {cls.start} - {cls.end} ({calculateDuration(cls.start, cls.end)})
                          </div>
                        </div>

                        <div className="flex-1 min-w-0 px-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[12px] sm:text-[13px] font-bold text-slate-900">{cls.title}</span>
                            {cls.isKrzeselko ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditWaitlistTarget(currentUser);
                                  setEditWaitlistCutoff(cls.waitlistCutoffMinutes || 30);
                                  setSelectedClass(cls);
                                  setIsEditWaitlistModalOpen(true);
                                }}
                                className="bg-blue-100 hover:bg-blue-200 text-blue-900 border border-blue-200 text-[9px] font-black px-2 py-0.5 rounded-md inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shadow-xs shrink-0"
                                title="Kliknij, aby zmienić czas gotowości bez utraty miejsca w kolejce"
                              >
                                <span>🪑 Krzesełko ({cls.waitlistCutoffMinutes >= 60 ? `${cls.waitlistCutoffMinutes / 60}h` : `${cls.waitlistCutoffMinutes} min`})</span>
                                <span className="text-[8px] opacity-70">✏️</span>
                              </button>
                            ) : (
                              <span className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-[9px] font-black px-2 py-0.5 rounded-md inline-flex items-center gap-1 shrink-0">
                                <span>✅ Grupa Główna</span>
                              </span>
                            )}
                          </div>

                          {cls.programmedWorkout && (
                            <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                              <span className="bg-amber-100 text-amber-950 font-black text-[9px] px-1.5 py-0.5 rounded border border-amber-300">
                                Trening {cls.programmedWorkout.index}/{cls.programmedWorkout.total}: {cls.programmedWorkout.workout.tytul}
                              </span>
                              {cls.programmedWorkout.workout.opis && (
                                <span className="text-[10px] text-slate-500 truncate max-w-[160px] sm:max-w-[250px]" title={cls.programmedWorkout.workout.opis}>
                                  ({cls.programmedWorkout.workout.opis})
                                </span>
                              )}
                            </div>
                          )}
                          <div className="text-[11px] sm:text-[12px] text-slate-500 mt-0.5 truncate">{cls.trainer || 'Brak trenera'}</div>
                        </div>

                        <div className="shrink-0 flex items-center justify-end gap-2.5 pl-1">
                          {cancelInfo && (
                            <div className="text-right hidden sm:block">
                              {cls.isKrzeselko ? (
                                <span className="inline-flex items-center gap-1 bg-blue-50 text-blue-700 font-bold px-2 py-1 rounded-lg text-[10px] border border-blue-200">
                                  🪑 Wypis bez limitu
                                </span>
                              ) : cancelInfo.status === 'countdown' ? (
                                <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-950 font-bold px-2 py-1 rounded-lg text-[10px] border border-amber-300 animate-pulse">
                                  {cancelInfo.label}
                                </span>
                              ) : cancelInfo.status === 'locked' ? (
                                <span className="inline-flex items-center gap-1 bg-rose-50 text-rose-700 font-bold px-2 py-1 rounded-lg text-[10px] border border-rose-200">
                                  🔒 Zablokowany wypis
                                </span>
                              ) : null}
                            </div>
                          )}

                          <button 
                            onClick={() => handleWypiszZListyAktywnych(cls.classKey, cls.title, cls.start, cls.fullDateObj)}
                            disabled={!cls.isKrzeselko && cancelInfo && !cancelInfo.canCancel}
                            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center shadow-md transition-transform shrink-0 ${
                              !cls.isKrzeselko && cancelInfo && !cancelInfo.canCancel
                                ? 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
                                : 'bg-[#ff2a43] hover:bg-rose-600 text-white hover:scale-105 cursor-pointer'
                            }`}
                            title={!cls.isKrzeselko && cancelInfo && !cancelInfo.canCancel ? cancelInfo.label : "Wypisz się z zajęć"}
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 sm:h-5 sm:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                              <path strokeLinecap="round" strokeLinejoin="round" d="M10 14l4 4m0-4l-4 4" />
                            </svg>
                          </button>
                        </div>

                      </div>
                    );
                  })
                )}
              </div>
              {myUpcomingClasses.length > 3 && (
                <div className="p-4 flex justify-center bg-white border-t border-slate-100">
                  <button 
                    onClick={() => setShowAllMyClasses(!showAllMyClasses)}
                    className="bg-white border border-slate-300 text-slate-700 font-bold px-6 py-2 rounded-full text-[11px] shadow-sm hover:bg-slate-50 transition-colors flex items-center gap-2 cursor-pointer uppercase tracking-wider"
                  >
                    <span className="text-slate-400">↕</span> 
                    {showAllMyClasses ? 'ZWIŃ LISTĘ' : `POKAŻ WSZYSTKIE (${myUpcomingClasses.length})`}
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* SEKCJA: TWOJE KARNETY */}
          {appRole === 'klubowicz' && (
            <section className="space-y-4">
              <h2 className="text-[13px] font-medium text-slate-500 uppercase tracking-wider pl-1">Twoje karnety</h2>
              <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
                <div className="p-6 space-y-4">
                  <h3 className="font-black text-xl text-slate-900 uppercase">
                    {currentUser.karnetyKlubowicza && currentUser.karnetyKlubowicza.length > 0 
                      ? currentUser.karnetyKlubowicza[0].nazwa 
                      : (currentUser.pass || 'Brak aktywnego karnetu')}
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    <span className="bg-slate-100 text-slate-700 px-4 py-1.5 rounded-full text-xs font-bold border border-slate-200">
                      Aktywne zapisy: {prawdziweZapisyKlubowicza}
                    </span>
                    {currentUser.karnetyKlubowicza && currentUser.karnetyKlubowicza.length > 0 && isContractPass(currentUser.karnetyKlubowicza[0]) && (
                      <span className="bg-amber-100 text-amber-900 px-4 py-1.5 rounded-full text-xs font-black border border-amber-300 uppercase tracking-wider">
                        Umowa 12M • Rata: {currentUser.karnetyKlubowicza[0].rata || '0 / 12'}
                      </span>
                    )}
                    {currentUser.karnetyKlubowicza && currentUser.karnetyKlubowicza.length > 0 && isQuantityPass(currentUser.karnetyKlubowicza[0]) && currentUser.karnetyKlubowicza[0].pozostaloWejsc !== null && currentUser.karnetyKlubowicza[0].pozostaloWejsc !== undefined && (
                      <span className="bg-sky-100 text-sky-900 px-4 py-1.5 rounded-full text-xs font-black border border-sky-200 flex items-center gap-1">
                        <span>🎟️ Wejścia:</span> 
                        <span className="text-amber-700">{currentUser.karnetyKlubowicza[0].pozostaloWejsc}</span> / <span>{currentUser.karnetyKlubowicza[0].poczatkoweWejsc || currentUser.karnetyKlubowicza[0].pozostaloWejsc}</span>
                        {currentUser.karnetyKlubowicza[0].transferredEntries > 0 && (
                          <span className="text-emerald-700 text-[9px] font-extrabold">(+{currentUser.karnetyKlubowicza[0].transferredEntries})</span>
                        )}
                      </span>
                    )}
                    {currentUser.karnetyKlubowicza && currentUser.karnetyKlubowicza.length > 0 && currentUser.karnetyKlubowicza[0].waznyDo && (
                      <span className="bg-slate-100 text-slate-700 px-4 py-1.5 rounded-full text-xs font-bold border border-slate-200">
                        Ważny do: {currentUser.karnetyKlubowicza[0].waznyDo}
                      </span>
                    )}
                    {currentUser.karnetyKlubowicza && currentUser.karnetyKlubowicza.length > 0 && isPassCurrentlySuspended(currentUser.karnetyKlubowicza[0], todayStr) && (
                      <span className="bg-amber-100 text-amber-900 px-4 py-1.5 rounded-full text-xs font-black border border-amber-200 flex items-center gap-1">
                        ⏸️ ZAWIESZONE: OD {currentUser.karnetyKlubowicza[0].zawieszonyOd} {currentUser.karnetyKlubowicza[0].zawieszonyDo ? `DO ${currentUser.karnetyKlubowicza[0].zawieszonyDo}` : ''}
                      </span>
                    )}
                    {currentUser.karnetyKlubowicza && currentUser.karnetyKlubowicza.length > 0 && currentUser.karnetyKlubowicza[0].blokadaDo && currentUser.karnetyKlubowicza[0].blokadaDo >= todayStr && (
                      <span className="bg-rose-100 text-rose-800 px-4 py-1.5 rounded-full text-xs font-black border border-rose-200 flex items-center gap-1">
                        ⚠️ ZABLOKOWANE: {currentUser.karnetyKlubowicza[0].blokadaOd ? `OD ${currentUser.karnetyKlubowicza[0].blokadaOd} ` : ''}DO {currentUser.karnetyKlubowicza[0].blokadaDo}
                      </span>
                    )}
                    {currentUser.blokadaDo && currentUser.blokadaDo >= todayStr && !(currentUser.karnetyKlubowicza && currentUser.karnetyKlubowicza[0]?.blokadaDo) && (
                      <span className="bg-rose-100 text-rose-800 px-4 py-1.5 rounded-full text-xs font-black border border-rose-200 flex items-center gap-1">
                        ⚠️ BLOKADA KONTA DO {currentUser.blokadaDo} {currentUser.powodBlokady ? `(${currentUser.powodBlokady})` : ''}
                      </span>
                    )}
                  </div>
                </div>
                <div className="bg-slate-50 border-t border-slate-100 p-4 flex justify-end">
                  <Link 
                    href="/karnet"
                    className="bg-white border border-slate-300 text-slate-800 font-bold px-6 py-2.5 rounded-full shadow-sm text-xs hover:bg-slate-100 transition-colors flex items-center gap-2 cursor-pointer"
                  >
                    <span className="text-slate-500 font-serif">$</span> KUP KARNET
                  </Link>
                </div>
              </div>
            </section>
          )}

        </div>
      )}

      {/* KOMUNIKAT DLA ADMINA: KLUBOWICZE BEZ AKTYWNEGO KARNETU, KTÓRZY MAJĄ ŚRODKI W PORTFELU */}
      {appRole === 'admin' && (() => {
        // Bufor ciągłości liczy baza co godzinę (karnety_bufor_przelicz) i oznacza karnet polem buforDo
        const wBuforze: { c: (typeof klienciList)[number]; nazwa: string; buforDo: string }[] = [];
        for (const c of klienciList) {
          const karnety: unknown = c.karnetyKlubowicza;
          if (!Array.isArray(karnety)) continue;
          for (const k of karnety as Record<string, unknown>[]) {
            if (k && typeof k.buforDo === 'string' && k.buforDo >= todayStr) {
              wBuforze.push({ c, nazwa: String(k.nazwa || 'Karnet'), buforDo: k.buforDo });
            }
          }
        }
        wBuforze.sort((x, y) => x.buforDo.localeCompare(y.buforDo));
        if (wBuforze.length === 0) return null;
        return (
          <section data-testid="karnety-w-buforze" className="bg-orange-50 border border-orange-300 rounded-2xl p-4 shadow-sm space-y-2">
            <div className="text-xs font-black uppercase tracking-wider text-orange-900">
              ⏳ Karnety w buforze ciągłości ({wBuforze.length})
            </div>
            <div className="text-[11px] text-orange-800">
              Karnet się skończył. Jeśli klubowicz kupi nowy karnet do końca dnia bufora, zachowa ciągłość i rabat. Bez zakupu następnego dnia karnet zniknie, a ciągłość zostanie przerwana. Kliknij, żeby otworzyć profil w zakładce Klienci.
            </div>
            <div className="flex flex-wrap gap-2">
              {wBuforze.map(({ c, nazwa, buforDo }, i) => (
                <Link
                  key={`${c.id}-${i}`}
                  href={`/raporty/klienci?klient=${encodeURIComponent(String(c.id))}`}
                  data-testid="karnet-w-buforze"
                  className="bg-white border border-orange-300 hover:border-orange-500 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-800 cursor-pointer transition-colors"
                >
                  {`${c.firstName || ''} ${c.lastName || ''}`.trim() || c.email || `#${c.id}`}
                  <span className="ml-2 text-slate-500 font-semibold">{nazwa}</span>
                  <span className="ml-2 text-orange-700">
                    {buforDo === todayStr ? 'ostatni dzień bufora: dziś' : `bufor: ${buforDo.slice(8, 10)}.${buforDo.slice(5, 7)}`}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        );
      })()}

      {appRole === 'admin' && (() => {
        const bezKarnetuZeSrodkami = klienciList
          .map((c: any) => ({ c, kwota: parseFloat(String(c.wallet || '0').replace(/[^0-9.-]/g, '')) || 0 }))
          .filter(({ c, kwota }) => {
            if (kwota <= 0) return false;
            const maAktywny = (c.karnetyKlubowicza || []).some((k: any) =>
              isContractPass(k) ||
              k.statusTekst?.includes('Oczekujący') ||
              ((k.waznyDo ? k.waznyDo >= todayStr : true) && !(k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined && k.pozostaloWejsc <= 0))
            );
            return !maAktywny;
          })
          .sort((a, b) => b.kwota - a.kwota);
        if (bezKarnetuZeSrodkami.length === 0) return null;
        return (
          <section data-testid="bez-karnetu-z-portfelem" className="bg-amber-50 border border-amber-300 rounded-2xl p-4 shadow-sm space-y-2">
            <div className="text-xs font-black uppercase tracking-wider text-amber-900">
              💰 Bez karnetu, ale ze środkami w portfelu ({bezKarnetuZeSrodkami.length})
            </div>
            <div className="text-[11px] text-amber-800">
              Ci klubowicze nie mają aktywnego karnetu, a mają pieniądze w portfelu. Kliknij, żeby otworzyć profil.
            </div>
            <div className="flex flex-wrap gap-2">
              {bezKarnetuZeSrodkami.map(({ c, kwota }) => (
                <button
                  key={c.id}
                  onClick={() => openProfile(c)}
                  className="bg-white border border-amber-300 hover:border-amber-500 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-800 cursor-pointer transition-colors"
                >
                  {`${c.firstName || ''} ${c.lastName || ''}`.trim() || c.email || `#${c.id}`}
                  <span className="ml-2 text-emerald-700">{kwota.toFixed(2)} PLN</span>
                </button>
              ))}
            </div>
          </section>
        );
      })()}

      {/* PANEL GŁÓWNY: PRZEŁĄCZNIK WIDOKÓW DLA ADMINA */}
      {appRole === 'admin' && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-sky-200 p-3 rounded-2xl shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setAdminViewTab('grafik')}
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer ${
                adminViewTab === 'grafik'
                  ? 'bg-sky-950 text-white shadow-md'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              📅 Grafik Zajęć
            </button>
            <button
              onClick={() => setAdminViewTab('operacje')}
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer ${
                adminViewTab === 'operacje'
                  ? 'bg-sky-950 text-white shadow-md'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              📋 Tabela Operacji ({filteredOperationsList.length})
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button 
              onClick={() => {
                setCountdownTitleInput('');
                setCountdownDateInput(todayStr);
                setIsCountdownModalOpen(true);
              }}
              className="bg-sky-900 hover:bg-sky-800 text-white px-3.5 py-2 rounded-xl text-xs font-black transition-colors shadow-sm flex items-center gap-1.5 cursor-pointer"
            >
              <span>⏳</span> + ODLICZANIE
            </button>
            {adminViewTab === 'grafik' && (
              <button 
                onClick={() => {
                  setEventModeType('kilkudniowe');
                  setIsMultiDayModalOpen(true);
                }}
                className="bg-amber-500 hover:bg-amber-600 text-slate-950 px-3.5 py-2 rounded-xl text-xs font-black transition-colors shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                <span>⛺</span> + WYDARZENIE KLUBU
              </button>
            )}
          </div>
        </div>
      )}

      {/* ZAKŁADKA 1: TABELA OPERACJI I ZAPISÓW (TYLKO ADMIN) */}
      {appRole === 'admin' && adminViewTab === 'operacje' && (
        <section className="space-y-4 animate-in fade-in">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white border border-sky-200 p-4 rounded-2xl shadow-sm">
            <div className="relative flex-1">
              <input
                type="text"
                placeholder="Szukaj po nazwisku, zajęciach, dacie lub godzinie..."
                value={operationsSearchQuery}
                onChange={(e) => setOperationsSearchQuery(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500 font-medium"
              />
              <svg className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500 hidden sm:inline">📅 Zakres dat:</span>
              <input
                type="date"
                value={operationsDateRange.from}
                onChange={(e) => setOperationsDateRange({ ...operationsDateRange, from: e.target.value })}
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 focus:outline-none"
              />
              <span className="text-slate-400 font-bold">-</span>
              <input
                type="date"
                value={operationsDateRange.to}
                onChange={(e) => setOperationsDateRange({ ...operationsDateRange, to: e.target.value })}
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 focus:outline-none"
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 text-slate-500 uppercase text-[10px] font-black tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="py-3.5 px-5 whitespace-nowrap">DATA OPERACJI</th>
                    <th className="py-3.5 px-5 whitespace-nowrap">KLUBOWICZ</th>
                    <th className="py-3.5 px-5 whitespace-nowrap">AKCJA</th>
                    <th className="py-3.5 px-5">ZAJĘCIA I SZCZEGÓŁY</th>
                    <th className="py-3.5 px-5 text-right whitespace-nowrap">ŹRÓDŁO OPERACJI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
                  {filteredOperationsList.map((op) => {
                    const client = klienciList.find(c => c.id === op.klient_id);
                    const clientName = client ? `${client.firstName || ''} ${client.lastName || ''}`.trim() : `Klubowicz #${op.klient_id}`;
                    const clientEmail = client?.email || '';
                    
                    const opDate = op.created_at ? new Date(op.created_at) : new Date();
                    const opDateFormatted = `${opDate.getFullYear()}-${String(opDate.getMonth() + 1).padStart(2, '0')}-${String(opDate.getDate()).padStart(2, '0')}`;
                    const opTimeFormatted = `${String(opDate.getHours()).padStart(2, '0')}:${String(opDate.getMinutes()).padStart(2, '0')}`;

                    let classDetailsResolved: any = null;
                    if (op.class_key && op.class_key.includes('_')) {
                      const lastUnderscore = op.class_key.lastIndexOf('_');
                      const cId = op.class_key.substring(0, lastUnderscore);
                      const dPart = op.class_key.substring(lastUnderscore + 1);
                      classDetailsResolved = findClassDetails(cId, dPart);
                    }

                    const isSignup = op.typ_operacji === 'zajecia_zapis';
                    const isAwans = op.typ_operacji === 'awans_z_krzesełka';
                    const isWypis = op.typ_operacji === 'zajecia_wypis';

                    return (
                      <tr key={op.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-4 px-5 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{opDateFormatted}</div>
                          <div className="text-[11px] text-slate-400 font-mono">{opTimeFormatted}</div>
                        </td>

                        <td className="py-4 px-5 whitespace-nowrap">
                          <div className="font-black text-slate-900">{clientName}</div>
                          {clientEmail && <div className="text-[11px] text-slate-400">{clientEmail}</div>}
                        </td>

                        <td className="py-4 px-5 whitespace-nowrap">
                          <span className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider ${
                            isSignup
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              : isAwans
                              ? 'bg-blue-100 text-blue-800 border border-blue-200'
                              : isWypis
                              ? 'bg-rose-100 text-rose-800 border border-rose-200'
                              : 'bg-slate-100 text-slate-800 border border-slate-200'
                          }`}>
                            {isSignup ? 'ZAPIS' : isAwans ? 'AWANS' : isWypis ? 'WYPIS' : op.typ_operacji}
                          </span>
                        </td>

                        <td className="py-4 px-5">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 font-bold text-slate-900">
                              <span>📌</span>
                              <span>
                                {classDetailsResolved
                                  ? `${classDetailsResolved.title} (${classDetailsResolved.displayDateStr} ${classDetailsResolved.start}-${classDetailsResolved.end})`
                                  : (op.opis?.split(' - ')[1] || op.opis || 'Trening grupowy')}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 pl-5 leading-tight">
                              {op.opis}
                            </div>
                          </div>
                        </td>

                        <td className="py-4 px-5 text-right whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600 bg-slate-100/80 px-2.5 py-1 rounded-lg border border-slate-200">
                            <span>📱</span> Klubowicz (Aplikacja)
                          </span>
                        </td>
                      </tr>
                    );
                  })}

                  {filteredOperationsList.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-slate-400 text-xs">
                        Brak zarejestrowanych operacji w wybranym filtrze.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
      {/* ZAKŁADKA 2: GRAFIK ZAJĘĆ */}
      {(appRole !== 'admin' || adminViewTab === 'grafik') && (
        <section className="space-y-4">
          <div className={`flex flex-col md:flex-row md:items-center justify-between gap-4 mb-2 ${(appRole === 'admin' || appRole === 'trener') ? 'bg-white border border-sky-200 p-4 rounded-2xl shadow-sm' : 'mt-8'}`}>
            <div className="flex items-center gap-3">
              <h2 className={`font-medium uppercase tracking-wider ${['klubowicz', 'trener'].includes(appRole) ? 'text-[13px] text-slate-500 pl-1' : 'text-base sm:text-lg font-black text-sky-950'}`}>
                {['klubowicz', 'trener'].includes(appRole) ? 'Grafik' : 'GRAFIK ZAJĘĆ'}
              </h2>
            </div>
            
            <div className="flex items-center justify-center gap-4 bg-white border border-slate-200 rounded-3xl p-2.5 shadow-sm self-start md:self-auto w-full md:w-auto">
              <button onClick={() => shiftWeek(-1)} className="w-10 h-10 bg-rose-500 hover:bg-rose-600 text-white rounded-full flex items-center justify-center shadow-md transition-transform hover:scale-105 cursor-pointer shrink-0">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
              </button>
              
              <div className="flex flex-col items-center min-w-[150px]">
                <label className="cursor-pointer flex flex-col items-center group relative">
                  <span className="text-xs font-black text-slate-800 uppercase tracking-wider text-center group-hover:text-sky-600 transition-colors">
                    {(() => {
                      const d1 = getMonday(selectedWeekDate);
                      const d2 = new Date(d1); d2.setDate(d2.getDate() + 4);
                      return `${d1.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' })} - ${d2.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' })}`;
                    })()}
                  </span>
                  <div className="mt-1.5 p-1.5 bg-slate-100 rounded-full border border-slate-200 shadow-sm group-hover:bg-sky-50 transition-colors">
                    ✏️
                  </div>
                  <input 
                    type="date" 
                    className="absolute opacity-0 inset-0 w-full h-full cursor-pointer" 
                    value={selectedWeekDate.toISOString().split('T')[0]} 
                    onChange={handleDateChange} 
                  />
                </label>
              </div>

              <button onClick={() => shiftWeek(1)} className="w-10 h-10 bg-rose-500 hover:bg-rose-600 text-white rounded-full flex items-center justify-center shadow-md transition-transform hover:scale-105 cursor-pointer shrink-0">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4 items-start">
            {dashboardDays.map((col, idx) => {
              const isToday =
                col.fullDate.getDate() === today.getDate() &&
                col.fullDate.getMonth() === today.getMonth() &&
                col.fullDate.getFullYear() === today.getFullYear();
              const aktywneWydarzeniaDnia = wydarzeniaKilkudniowe.filter((w: any) => col.isoDate >= w.dateFrom && col.isoDate <= w.dateTo);
              const czyObózAktywny = aktywneWydarzeniaDnia.length > 0;
              
              const standardoweDnia = czyObózAktywny ? [] : zapisaneZajecia
                .filter((item: any) => item.days && item.days[col.key])
                .map((item: any) => {
                  const classKey = `${item.id}_${col.date}`;
                  const override = nadpisaneZajeciaDni[classKey];
                  return override ? { ...item, ...override } : item;
                })
                .filter((item: any) => {
                  if (appRole === 'klubowicz' && item.isUsunięte) return false;
                  return true;
                });
                const jednorazoweDnia = czyObózAktywny ? [] : jednorazoweZajecia
                .filter((item: any) => item.displayDate === col.date)
                .map((item: any) => {
                  const classKey = `${item.id}_${col.date}`;
                  const override = nadpisaneZajeciaDni[classKey];
                  return override ? { ...item, ...override } : item;
                })
                .filter((item: any) => {
                  if (appRole === 'klubowicz' && item.isUsunięte) return false;
                  return true;
                });

              const zajeciaDnia = [...standardoweDnia, ...jednorazoweDnia].sort((a: any, b: any) => (a.start || "").localeCompare(b.start || ""));
              const isPastDay = col.isoDate < todayStr;
              const isOtherDay = !isToday;
              const hasAnyItems = zajeciaDnia.length > 0 || aktywneWydarzeniaDnia.length > 0;
              const isExpanded = expandedDays[col.isoDate] || false;

              const renderEventsAndClasses = () => (
                <>
                  {aktywneWydarzeniaDnia.map((wydarzenie: any) => (
                    <div key={wydarzenie.id} className="bg-rose-100 border border-rose-300 rounded-xl p-3 text-center space-y-1.5 shadow-sm relative group">
                      <div className="py-1 px-2 bg-rose-200 text-rose-950 font-black rounded-lg text-[11px] uppercase tracking-wider border border-rose-300">
                        {wydarzenie.title}
                      </div>
                      <div className="text-[10px] text-rose-900 font-bold">
                        Odwołano zajęcia z powodu wydarzenia
                      </div>
                      <div className="flex items-center justify-between text-[9px] text-rose-800 font-bold px-1 pt-1 border-t border-rose-200">
                        <span>{wydarzenie.dateFrom} - {wydarzenie.dateTo}</span>
                        {appRole === 'admin' && (
                          <button 
                            onClick={() => handleDeleteMultiDayEvent(wydarzenie.id)}
                            className="text-rose-700 hover:text-rose-950 cursor-pointer underline"
                            title="Usuń wydarzenie"
                          >
                            Usuń
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <div className="space-y-2">
                    {zajeciaDnia.length === 0 && aktywneWydarzeniaDnia.length === 0 ? (
                      <div className="py-6 text-center text-[11px] text-slate-400 font-medium">
                        Brak zajęć w tym dniu.
                      </div>
                    ) : (
                      zajeciaDnia.map((item: any, classIdx: number) => {
                        const durationText = calculateDuration(item.start, item.end);
                        const classKey = `${item.id}_${col.date}`;
                        const classKeyUnique = `${item.id}_${col.date}_${classIdx}`;
                        const zapisani = zapisyNaZajecia[classKey] || [];
                        const limitZajec = item.limit || 12;
                        const zapisaniGlowna = zapisani.filter((s: any) => s.status === 'zapisany');
                        const zapisaniKrzeselko = zapisani.filter((s: any) => s.status === 'krzesełko');
                        const liczbaGlowna = zapisaniGlowna.length;
                        const liczbaKrzesełko = zapisaniKrzeselko.length;
                        const isFull = liczbaGlowna >= limitZajec;
                        const isPastTime = col.isoDate === todayStr && (item.start < currentTimeStr);
                        const isPastEvent = isPastDay || isPastTime;
                        
                        // Trener i admin mają zawsze dostęp do minionych zajęć, blokada dotyczy tylko klubowiczów
                        const isLockedForClient = appRole === 'klubowicz' && isPastEvent;

                        const autoCancelStatus = checkClassAutoCancellation(item, col.date, zapisani);
                        const isClassCancelled = item.isOdwołane || autoCancelStatus.isAutoCancelled;
                        const topColor = getTopBorderColor(item.title, isClassCancelled, item.isUsunięte);
                        
                        const progInfo = getProgrammedWorkout(item, col.isoDate, col.date);

                        const mySignupEntry = currentUser ? zapisani.find((s: any) => String(s.klient_id || s.id) === String(currentUser.id)) : null;
                        const isUserInMainGroup = mySignupEntry && mySignupEntry.status === 'zapisany';
                        const isUserInWaitlist = mySignupEntry && mySignupEntry.status === 'krzesełko';

                        const hasValidPassOnColDate = appRole === 'klubowicz' && currentUser?.karnetyKlubowicza?.some((k: any) => isPassValidForClassDate(k, col.isoDate, todayStr));
                        const isPassRestrictedForClass = Boolean(
                          hasValidPassOnColDate &&
                          !currentUser.karnetyKlubowicza.some((k: any) => isPassValidForClassDate(k, col.isoDate, todayStr) && checkPassAllowsClass(k, item.title, dostepneKarnety)) &&
                          !dostepObejmujeZajecia(currentUser, item.title, col.isoDate)
                        );

                        const cancelDeadlineInfo = getCancelDeadlineInfo(item, col.date);
                        const isMenuOpen = activeMenuClassId === classKeyUnique;

                        return (
                          <div
                            key={classIdx}
                            onClick={() => {
                              if (isClassCancelled || item.isUsunięte) return;
                              if (isLockedForClient) {
                                showToast("Te zajęcia już się odbyły. Zapisy oraz wypisy nie są już możliwe.", 'info');
                                return;
                              }
                              if (isPassRestrictedForClass && !isUserInMainGroup && !isUserInWaitlist) {
                                showToast(`Twój karnet obowiązujący w tym dniu nie upoważnia do zapisu na zajęcia "${item.title}".`, 'warning');
                              }
                              setSelectedClass({
                                ...item,
                                displayDate: col.date,
                                isoDate: col.isoDate, 
                                durationText,
                                programmedWorkout: progInfo
                              });
                              setIsSearchingClient(false);
                              setSearchClientQuery('');
                            }}
                            style={{ borderTopWidth: '3.5px', borderTopStyle: 'solid', borderTopColor: topColor }}
                            className={`bg-white border rounded-xl p-2.5 space-y-1.5 shadow-sm transition-all relative ${
                              isMenuOpen ? 'z-[60]' : 'z-10'
                            } ${
                              isClassCancelled || item.isUsunięte
                                ? 'border-rose-200 opacity-80 cursor-default bg-rose-50/20'
                                : isLockedForClient
                                ? 'border-slate-200 opacity-60 cursor-not-allowed grayscale-[30%]'
                                : isUserInMainGroup
                                ? 'border-emerald-300 ring-2 ring-emerald-400/40 bg-emerald-50/20 hover:shadow-md cursor-pointer'
                                : isUserInWaitlist
                                ? 'border-blue-300 ring-2 ring-blue-400/40 bg-blue-50/20 hover:shadow-md cursor-pointer'
                                : isPassRestrictedForClass
                                ? 'border-amber-200/80 bg-amber-50/15 hover:shadow-md cursor-pointer'
                                : 'border-sky-100 cursor-pointer hover:border-sky-300 hover:shadow-md'
                            }`}
                          >
                            <div className="flex justify-between items-center gap-1.5">
                              <div className="flex items-baseline gap-1.5 truncate">
                                <span className={`text-xs sm:text-sm font-black shrink-0 ${isClassCancelled && !item.isUsunięte ? 'text-slate-400 line-through decoration-rose-400' : 'text-slate-900'}`}>{item.start}</span>
                                <h3 className={`text-[11px] sm:text-xs font-bold truncate ${isClassCancelled && !item.isUsunięte ? 'text-slate-400 line-through decoration-rose-400' : 'text-slate-800'}`} title={item.title}>{item.title}</h3>
                              </div>
                              
                              <div className="flex items-center gap-1 shrink-0">
                                {isUserInMainGroup && !isClassCancelled && !item.isUsunięte && (
                                  <span className="bg-emerald-500 text-white font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider shadow-xs animate-in fade-in zoom-in-95">
                                    ✅ ZAPISANY
                                  </span>
                                )}
                                {isUserInWaitlist && !isClassCancelled && !item.isUsunięte && (
                                  <span className="bg-blue-600 text-white font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider shadow-xs animate-in fade-in zoom-in-95">
                                    🪑 REZERWA
                                  </span>
                                )}
                                {isPassRestrictedForClass && !isUserInMainGroup && !isUserInWaitlist && !isClassCancelled && !item.isUsunięte && (
                                  <span className="bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[9px] sm:text-[10px] px-2.5 py-1 rounded-md uppercase tracking-wider inline-flex items-center gap-1 shadow-xs">
                                    <span>⚠️</span> Inny karnet
                                  </span>
                                )}

                                {isLockedForClient && !isClassCancelled && !item.isUsunięte && (
                                  <span className="text-slate-400 text-xs shrink-0" title="Zajęcia zablokowane (minęły)">
                                    🔒
                                  </span>
                                )}

                                {appRole === 'admin' && (
                                  <div className="relative" onClick={(e) => e.stopPropagation()}>
                                    <button 
                                      onClick={() => setActiveMenuClassId(isMenuOpen ? null : classKeyUnique)}
                                      className="p-1 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer text-xs"
                                      title="Ustawienia zajęć"
                                    >
                                      ⚙️
                                    </button>

                                    {isMenuOpen && (
                                      <div className="absolute right-0 mt-2 w-52 bg-white border border-slate-200 rounded-2xl shadow-2xl py-2 z-[100] text-xs">
                                        <button onClick={() => { openHistoryModal(item, col.date); setActiveMenuClassId(null); }} className="w-full text-left px-4 py-2 text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2 cursor-pointer">
                                          🕒 Historia zajęć
                                        </button>
                                        <button onClick={() => { showToast("Wiadomości wysyłane są bezpośrednio z poziomu aplikacji.", 'info'); setActiveMenuClassId(null); }} className="w-full text-left px-4 py-2 text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2 cursor-pointer">
                                          ✉️ Wyślij wiadomość
                                        </button>
                                        <button onClick={() => { 
                                          setEditClassModalData({ ...item, displayDate: col.date });
                                          const [sh = '08', sm = '00'] = (item.start || '08:00').split(':');
                                          const [eh = '09', em = '00'] = (item.end || '09:00').split(':');
                                          setEditStartHour(sh);
                                          setEditStartMin(sm);
                                          setEditEndHour(eh);
                                          setEditEndMin(em);
                                          setEditTrainer(item.trainer || (zespolTrenerzy.length > 0 ? (zespolTrenerzy[0].imie_nazwisko || zespolTrenerzy[0].nazwa) : ''));
                                          setEditLimit(String(item.limit || 12));
                                          setActiveMenuClassId(null); 
                                        }} className="w-full text-left px-4 py-2 text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2 cursor-pointer">
                                          ✏️ Edytuj zajęcia
                                        </button>

                                        {!item.isOdwołane && !item.isUsunięte ? (
                                          <>
                                            <button onClick={() => { 
                                              const [sh = '14', sm = '15'] = (item.start || '14:15').split(':');
                                              const [eh = '15', em = '15'] = (item.end || '15:15').split(':');
                                              setDupDate('2026-' + col.date.split('/').reverse().join('-'));
                                              setDupStartHour(sh);
                                              setDupStartMin(sm);
                                              setDupEndHour(eh);
                                              setDupEndMin(em);
                                              setDupPlan(item.title || '');
                                              setDupTrainer(item.trainer || (zespolTrenerzy.length > 0 ? (zespolTrenerzy[0].imie_nazwisko || zespolTrenerzy[0].nazwa) : ''));
                                              setDupLimit(String(item.limit || 12));
                                              setDuplicateModalData(true);
                                              setActiveMenuClassId(null); 
                                            }} className="w-full text-left px-4 py-2 text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2 cursor-pointer">
                                              📋 Duplikuj
                                            </button>
                                            <button onClick={() => handleToggleOdwolajZajecia(item, col.date)} className="w-full text-left px-4 py-2 text-rose-600 hover:bg-rose-50 font-bold flex items-center gap-2 cursor-pointer">
                                              ❌ Odwołaj zajęcia
                                            </button>
                                            <button onClick={() => handleToggleUsunZajecia(item, col.date)} className="w-full text-left px-4 py-2 text-rose-600 hover:bg-rose-50 font-bold flex items-center gap-2 cursor-pointer">
                                              🗑️ Usuń zajęcia
                                            </button>
                                          </>
                                        ) : (
                                          <button onClick={() => {
                                            if (item.isOdwołane) handleToggleOdwolajZajecia(item, col.date);
                                            if (item.isUsunięte) handleToggleUsunZajecia(item, col.date);
                                          }} className="w-full text-left px-4 py-2 text-emerald-700 hover:bg-emerald-50 font-bold flex items-center gap-2 cursor-pointer">
                                            🔄 Przywróć zajęcia
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>

                            {(isUserInMainGroup || isUserInWaitlist) && !isClassCancelled && !item.isUsunięte && cancelDeadlineInfo && (
                              <div className="pt-0.5">
                                {isUserInWaitlist ? (
                                  <div className="bg-blue-100 text-blue-900 font-bold text-[9px] px-2 py-0.5 rounded-md inline-flex items-center gap-1 border border-blue-200">
                                    🪑 Wypis bez limitu czasu
                                  </div>
                                ) : cancelDeadlineInfo.status === 'countdown' ? (
                                  <div className="bg-amber-100/90 border border-amber-300 text-amber-950 font-bold text-[9px] px-2 py-0.5 rounded-md inline-flex items-center gap-1 animate-pulse">
                                    {cancelDeadlineInfo.label}
                                  </div>
                                ) : cancelDeadlineInfo.status === 'locked' ? (
                                  <div className="bg-rose-100 text-rose-800 font-bold text-[9px] px-2 py-0.5 rounded-md inline-flex items-center gap-1 border border-rose-200">
                                    🔒 Brak możliwości wypisu
                                  </div>
                                ) : null}
                              </div>
                            )}

                            {progInfo && !isClassCancelled && !item.isUsunięte && (
                              <div className="bg-amber-50/90 border border-amber-200 rounded-lg p-1.5 text-[10px] space-y-0.5 shadow-2xs">
                                <div className="flex items-center justify-between text-amber-950 font-black">
                                  <span className="truncate">🏋️ {progInfo.workout.tytul}</span>
                                  <span className="bg-amber-200 text-amber-900 px-1 py-0.2 rounded text-[9px] font-mono shrink-0 ml-1">#{progInfo.index}/{progInfo.total}</span>
                                </div>
                                {progInfo.workout.opis && (
                                  <div className="text-slate-600 text-[9px] line-clamp-2 leading-tight">
                                    {progInfo.workout.opis}
                                  </div>
                                )}
                              </div>
                            )}
                            
                            {item.isUsunięte ? (
                              <div className="py-0.5 px-2 bg-rose-100 text-rose-800 font-black text-center rounded text-[10px] uppercase tracking-wider border border-rose-200">
                                USUNIĘTE
                              </div>
                            ) : isClassCancelled ? (
                              <div
                                data-testid="zajecia-odwolane"
                                data-rodzaj={autoCancelStatus.rodzaj || 'klub'}
                                className="flex items-center gap-2 rounded-lg border border-rose-200 bg-gradient-to-r from-rose-50 to-white px-2 py-1.5 shadow-xs"
                              >
                                <span className="w-6 h-6 shrink-0 rounded-full bg-rose-500 text-white flex items-center justify-center text-[11px] font-black shadow-sm" aria-hidden="true">✕</span>
                                <div className="min-w-0 leading-tight">
                                  <div className="text-[10px] font-black uppercase tracking-wider text-rose-700">Odwołane</div>
                                  {autoCancelStatus.rodzaj === 'za_malo' ? (
                                    <div className="text-[10px] font-semibold text-rose-900/80">
                                      Za mało chętnych
                                      {autoCancelStatus.minimum ? (
                                        <span className="ml-1 inline-flex items-center rounded-full bg-rose-100 border border-rose-200 px-1.5 py-px font-black text-rose-800" data-testid="zajecia-odwolane-liczby">
                                          👥 {autoCancelStatus.zapisanych ?? 0}/{autoCancelStatus.minimum}
                                        </span>
                                      ) : null}
                                    </div>
                                  ) : (
                                    <div className="text-[10px] font-semibold text-rose-900/80">Decyzja klubu</div>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-1 text-[10px]">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className={`font-bold px-1.5 py-0.5 rounded border leading-none ${
                                    isFull ? 'bg-rose-100 text-rose-900 border-rose-200' : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                  }`}>
                                    👥 {liczbaGlowna}/{limitZajec}
                                  </span>
                                  {liczbaKrzesełko > 0 && (
                                    <span className="bg-blue-100 text-blue-900 font-bold px-1.5 py-0.5 rounded border border-blue-200 leading-none">
                                      🪑 {liczbaKrzesełko}
                                    </span>
                                  )}
                                </div>
                                <span className="text-slate-400 font-medium whitespace-nowrap text-[9px] sm:text-[10px]">
                                  ⏱ {durationText}
                                </span>
                              </div>
                            )}

                            <div className="text-[10px] text-slate-600 font-medium border-t border-slate-100 pt-1 flex items-center gap-1 truncate">
                              <span className="text-[9px]">👤</span>
                              <span className="truncate">{item.trainer || 'Brak trenera'}</span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              );

              return (
                <div
                  key={idx}
                  className={`space-y-2.5 p-3 rounded-2xl border-2 transition-all ${
                    isToday
                      ? 'bg-white border-rose-500 shadow-lg ring-2 ring-rose-300/60'
                      : 'bg-sky-50/50 border-sky-200/80 shadow-sm'
                  }`}
                >
                  <div className={`p-3 rounded-xl text-center flex flex-col items-center justify-center gap-1.5 shadow-sm transition-all ${
                    isToday 
                      ? 'bg-gradient-to-br from-rose-600 to-rose-700 text-white shadow-rose-200' 
                      : 'bg-gradient-to-br from-sky-900 to-slate-900 text-white'
                  }`}>
                    <div className="text-sm sm:text-base font-black uppercase tracking-wider drop-shadow-xs">
                      {col.day}
                    </div>
                    <div className={`inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg text-xs sm:text-sm font-black font-mono tracking-wide shadow-xs ${
                      isToday ? 'bg-white text-rose-800' : 'bg-white/15 text-sky-100 border border-white/20'
                    }`}>
                      <span>📅</span>
                      <span>{col.date}</span>
                    </div>
                  </div>
                  
                  {isOtherDay && hasAnyItems ? (
                    <div className="space-y-2">
                      <button
                        onClick={() => toggleDay(col.isoDate)}
                        className="w-full bg-slate-100 hover:bg-slate-200/80 text-slate-700 font-black text-[11px] uppercase tracking-wider py-2 px-3 rounded-xl flex items-center justify-center transition-colors cursor-pointer border border-slate-300 shadow-xs"
                      >
                        {isPastDay
                          ? (isExpanded ? 'Zwiń minione zajęcia ⌃' : `Pokaż minione zajęcia (${zajeciaDnia.length + aktywneWydarzeniaDnia.length}) ⌄`)
                          : (isExpanded ? 'Zwiń zajęcia ⌃' : `Pokaż zajęcia (${zajeciaDnia.length + aktywneWydarzeniaDnia.length}) ⌄`)}
                      </button>
                      {isExpanded && (
                        <div className="space-y-2 mt-2 animate-in fade-in slide-in-from-top-2 duration-200">
                          {renderEventsAndClasses()}
                        </div>
                      )}
                    </div>
                  ) : (
                    renderEventsAndClasses()
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* SEKCJA DLA ADMINA: KLIENCI */}
      {appRole === 'admin' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start pt-4">
          <section className="lg:col-span-12 space-y-3">
            <div className="flex items-center justify-between">
              <Link
                href="/raporty/klienci"
                className="text-base font-bold uppercase tracking-wider text-sky-900 hover:text-sky-700 flex items-center gap-2 transition-colors cursor-pointer group"
              >
                KLIENCI ({klienciList.length}) <span className="text-xs group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform">↗</span>
              </Link>
            </div>
            <div className="bg-white border border-sky-200 rounded-2xl p-5 space-y-4 shadow-sm">
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Szukaj klienta po imieniu, nazwisku lub e-mail..."
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  className="flex-1 bg-sky-50 border border-sky-200 rounded-xl px-4 py-2.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-sky-500 transition-colors"
                />
              </div>
              <div className="space-y-3 max-h-[450px] overflow-y-auto pr-1">
                {filteredClients.length === 0 ? (
                  <div className="text-center py-10 text-slate-400 text-xs font-medium">
                    Brak klientów pasujących do wyszukiwania.
                  </div>
                ) : (
                  filteredClients.map((client) => {
                    const maKarnet = client.karnetyKlubowicza && client.karnetyKlubowicza.length > 0;
                    const nazwaKarnetu = maKarnet ? client.karnetyKlubowicza.map((k: any) => k.nazwa).join(', ') : (client.pass || 'Brak karnetu');
                    const aktywnyKarnetZawieszony = (client.karnetyKlubowicza || []).find((k: any) => isPassCurrentlySuspended(k, todayStr));
                    const aktywnaBlokada = (client.karnetyKlubowicza || []).find((k: any) => k.blokadaDo && k.blokadaDo >= todayStr) || (client.blokadaDo && client.blokadaDo >= todayStr);
                    let ostatecznaData = 'Brak';
                    let badgeColorClass = 'bg-emerald-100 text-emerald-800 border-emerald-200';
                    let firstPass = null;

                    if (maKarnet) {
                      firstPass = client.karnetyKlubowicza[0];
                      const earliestPass = client.karnetyKlubowicza.reduce((earliest: any, k: any) => {
                        if (!earliest) return k;
                        return (k.waznyDo < earliest.waznyDo) ? k : earliest;
                      }, null);
                      if (earliestPass) {
                        ostatecznaData = earliestPass.waznyDo;
                        let isPending = earliestPass.statusTekst?.includes('Oczekujący');
                        let isExpiring = false;
                        if (!isPending) {
                          const todayDate = new Date();
                          todayDate.setHours(0, 0, 0, 0);
                          const expDate = new Date(earliestPass.waznyDo);
                          expDate.setHours(0, 0, 0, 0);
                          const diffDays = Math.ceil((expDate.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
                          if (diffDays <= 5) isExpiring = true;
                          if (isQuantityPass(earliestPass) && earliestPass.pozostaloWejsc !== null && earliestPass.pozostaloWejsc !== undefined) {
                            if (earliestPass.pozostaloWejsc <= 2) isExpiring = true;
                          }
                        }
                        if (isPending) {
                          badgeColorClass = 'bg-amber-100 text-amber-800 border-amber-200';
                        } else if (isExpiring) {
                          badgeColorClass = 'bg-rose-100 text-rose-800 border-rose-200';
                        }
                      }
                    }
                    return (
                      <div
                        key={client.id}
                        className="bg-sky-50/50 border border-sky-100 rounded-xl p-4 space-y-3 hover:border-sky-300 transition-all shadow-sm"
                      >
                        <div className="flex justify-between items-start">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-sky-100 border-2 border-amber-500 rounded-full overflow-hidden flex items-center justify-center font-bold text-sky-900 text-xs shrink-0 shadow-sm">
                              {client.avatarUrl ? (
                                <img src={client.avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                              ) : (
                                '👤'
                              )}
                            </div>
                            <div>
                              <h4 className="font-bold text-slate-900 text-xs">{client.firstName} {client.lastName}</h4>
                              <span className="text-[10px] text-slate-500 block mt-0.5">📞 {client.phone || 'Brak telefonu'}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 text-slate-400 text-xs">
                            <button onClick={() => setTableActionClient(client)} className="hover:text-slate-700 cursor-pointer p-1.5 bg-white border border-slate-200 rounded-md shadow-sm" title="Zarządzaj klubowiczem">✏️</button>
                          </div>
                        </div>
                        <div className="text-[11px] font-bold text-sky-900 pl-1 flex flex-col gap-1 items-start">
                          <div className="flex flex-wrap gap-2 items-center">
                            <span>Karnet: {nazwaKarnetu}</span>
                            {maKarnet && (
                              <span className={`px-2 py-0.5 rounded-md border text-[9px] uppercase tracking-wider ${badgeColorClass}`}>
                                Wygasa: {ostatecznaData}
                              </span>
                            )}
                            {maKarnet && firstPass && isContractPass(firstPass) && (
                              <>
                                <span className="bg-amber-100 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded-md border border-amber-200 flex items-center gap-1">
                                  <span>💳 Rata:</span>
                                  <span className="text-amber-950 font-bold">{firstPass.rata || '1 / 12'}</span>
                                </span>
                                <span className="bg-sky-100 text-sky-900 text-[10px] font-black px-2 py-0.5 rounded-md border border-sky-200 flex items-center gap-1">
                                  <span>❄️ Zawieszenie:</span>
                                  <span className="text-sky-950 font-bold">{firstPass.contractSuspensionDaysLeft !== undefined ? firstPass.contractSuspensionDaysLeft : 30} / 30 dni</span>
                                </span>
                              </>
                            )}
                            {maKarnet && firstPass && isQuantityPass(firstPass) && firstPass.pozostaloWejsc !== null && firstPass.pozostaloWejsc !== undefined && (
                              <span className="bg-sky-100 text-sky-900 text-[10px] font-black px-2 py-0.5 rounded-md border border-sky-200 flex items-center gap-1">
                                <span>🎟️ Wejścia:</span> 
                                <span className="text-amber-700">{firstPass.pozostaloWejsc}</span> / <span>{firstPass.poczatkoweWejsc || firstPass.pozostaloWejsc}</span>
                                {firstPass.transferredEntries > 0 && (
                                  <span className="text-emerald-700 text-[9px] font-extrabold">(+{firstPass.transferredEntries})</span>
                                )}
                              </span>
                            )}
                          </div>
                          {aktywnyKarnetZawieszony && (
                            <span className="bg-amber-100 text-amber-900 text-[9px] uppercase tracking-wider font-black px-2 py-1 rounded border border-amber-200 block">
                              ⏸️ ZAWIESZONE: OD {aktywnyKarnetZawieszony.zawieszonyOd} {aktywnyKarnetZawieszony.zawieszonyDo ? `DO ${aktywnyKarnetZawieszony.zawieszonyDo}` : ''}
                            </span>
                          )}
                          {aktywnaBlokada && (
                            <span className="bg-rose-100 text-rose-800 text-[9px] uppercase tracking-wider font-black px-2 py-1 rounded border border-rose-200 block">
                              ⚠️ ZABLOKOWANE: DO {client.blokadaDo || (client.karnetyKlubowicza && client.karnetyKlubowicza[0]?.blokadaDo)}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {aktywnaBlokada ? (
                            <span className="px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider bg-rose-100 text-rose-800 border border-rose-200 uppercase">
                              ZABLOKOWANE
                            </span>
                          ) : aktywnyKarnetZawieszony ? (
                            <span className="px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider bg-amber-100 text-amber-900 border border-amber-300 uppercase">
                              ZAWIESZONY
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-200 uppercase">
                              {client.status || 'AKTYWNY'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* MODAL: KUP KARNET */}
      {isBuyPassModalOpen && (() => {
        const effectiveDiscount = getEffectiveDiscount(currentUser);
        const selectedPassDef = dostepneKarnety.find(k => k.nazwa === selectedBuyPass);
        const isContract = isContractPass(selectedPassDef) || isContractPass({ nazwa: selectedBuyPass });
        const basePrice = selectedPassDef ? parseFloat(selectedPassDef.cena) : 0;
        const discountedPrice = (effectiveDiscount.percent > 0 && !isContract && basePrice > 150) 
          ? basePrice * (1 - effectiveDiscount.percent / 100) 
          : basePrice;

        return (
          <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
              <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">🎟️ Kup / Przedłuż karnet</h3>
                <button onClick={() => setIsBuyPassModalOpen(false)} className="text-slate-400 font-bold hover:text-slate-700 cursor-pointer">✕</button>
              </div>
              <form onSubmit={handleBuyPassSubmit} className="space-y-4 text-xs">
                <div className="bg-sky-50 border border-sky-100 rounded-xl p-3 text-sky-900 font-medium">
                  Wybierz karnet, aby opłacić go ze środków w portfelu lub przypisać do konta.
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Wybierz karnet *</label>
                  <select
                    required
                    value={selectedBuyPass}
                    onChange={(e) => setSelectedBuyPass(e.target.value)}
                    className="w-full bg-white border border-sky-200 rounded-xl px-3.5 py-3 font-bold focus:outline-none focus:border-blue-500 cursor-pointer text-slate-800"
                  >
                    <option value="" disabled>-- Wybierz karnet --</option>
                    {dostepneKarnety.map(k => {
                      const isItemContract = isContractPass(k);
                      const kBasePrice = parseFloat(k.cena) || 0;
                      const kFinalPrice = (effectiveDiscount.percent > 0 && !isItemContract && kBasePrice > 150) 
                        ? (kBasePrice * (1 - effectiveDiscount.percent / 100)).toFixed(2)
                        : k.cena;
                      return (
                        <option key={k.id} value={k.nazwa}>
                          {k.nazwa} (Cena: {kFinalPrice} PLN {effectiveDiscount.percent > 0 && !isItemContract && kBasePrice > 150 ? `| Rabat ${effectiveDiscount.percent}%` : ''} {isItemContract ? '• Umowa 12M' : ''})
                        </option>
                      );
                    })}
                  </select>
                </div>

                {selectedBuyPass && selectedPassDef && (
                  <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-3 space-y-1.5 text-[11px]">
                    <div className="flex justify-between text-slate-600">
                      <span>Cena katalogowa:</span>
                      <span className="font-bold">{basePrice.toFixed(2)} PLN</span>
                    </div>
                    {effectiveDiscount.percent > 0 && !isContract && basePrice > 150 && (
                      <div className="flex justify-between text-emerald-700 font-bold">
                        <span>Naliczony rabat {effectiveDiscount.label}:</span>
                        <span>-{effectiveDiscount.percent}% (-{(basePrice - discountedPrice).toFixed(2)} PLN)</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-900 font-black text-xs pt-1 border-t border-amber-200">
                      <span>Do zapłaty:</span>
                      <span className="text-emerald-700">{discountedPrice.toFixed(2)} PLN</span>
                    </div>
                  </div>
                )}

                {currentUser?.karnetyKlubowicza?.length > 0 && (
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
                          <span className="font-bold text-slate-800">Przedłużenie (Oczekujący)</span>
                          <span className="text-[10px] text-slate-500">Zacznie obowiązywać po wygaśnięciu obecnego</span>
                        </div>
                      </label>
                    </div>
                  </div>
                )}
                <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                  <button type="button" onClick={() => setIsBuyPassModalOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-3 rounded-xl transition-colors cursor-pointer">
                    Anuluj
                  </button>
                  <button type="submit" className="bg-blue-600 hover:bg-blue-700 text-white font-black px-6 py-3 rounded-xl uppercase transition-colors shadow-sm cursor-pointer">
                    Kupuję i zatwierdzam
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL: ZARZĄDZANIE UCZESTNIKAMI ZAJĘĆ */}
      {selectedClass && (() => {
        const classKey = `${selectedClass.id}_${selectedClass.displayDate}`;
        const zapisaniWszyscy = zapisyNaZajecia[classKey] || [];
        const limitZajec = selectedClass.limit || 12;
        
        const sortAlfabet = (a: any, b: any) => {
          const nameA = `${a.firstName || ''} ${a.lastName || ''}`.trim().toLowerCase();
          const nameB = `${b.firstName || ''} ${b.lastName || ''}`.trim().toLowerCase();
          return nameA.localeCompare(nameB);
        };

        const sortAttendanceAndAlfabet = (a: any, b: any) => {
          const aOznaczony = !!(a.obecny || a.nieobecny);
          const bOznaczony = !!(b.obecny || b.nieobecny);
          if (!aOznaczony && bOznaczony) return -1;
          if (aOznaczony && !bOznaczony) return 1;
          return sortAlfabet(a, b);
        };

        const glownaNieposortowana = zapisaniWszyscy.filter(u => u.status === 'zapisany');
        const listaGlowna = [...glownaNieposortowana].sort(sortAttendanceAndAlfabet);
        const listaKrzesełko = zapisaniWszyscy.filter(u => u.status === 'krzesełko');
        
        const isFull = glownaNieposortowana.length >= limitZajec;
        const isUserSignedUp = currentUser && zapisaniWszyscy.some((u: any) => String(u.klient_id || u.id) === String(currentUser.id));
        const filteredSuggestions = klienciList
          .filter(c =>
            `${c.firstName || ''} ${c.lastName || ''}`.toLowerCase().includes(searchClientQuery.toLowerCase()) ||
            (c.email || '').toLowerCase().includes(searchClientQuery.toLowerCase())
          )
          .sort(sortAlfabet);
        
        const canManageClass = appRole === 'admin' || appRole === 'trener';

        let d = '01', m = '01';
        if (selectedClass.displayDate && selectedClass.displayDate.includes('/')) {
          [d, m] = selectedClass.displayDate.split('/');
        } else if (selectedClass.isoDate && selectedClass.isoDate.includes('-')) {
          const p = selectedClass.isoDate.split('-');
          m = p[1]; d = p[2];
        }
        const yr = selectedWeekDate ? selectedWeekDate.getFullYear() : new Date().getFullYear();
        const cDate = new Date(yr, parseInt(m, 10) - 1, parseInt(d, 10));
        const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
        const dayName = dayNames[cDate.getDay()];
        const fullDateDisplay = `${dayName}, ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${yr}`;
        const durationDisplay = calculateDuration(selectedClass.start, selectedClass.end);

        // WERYFIKACJA ROZPOCZĘCIA TRENINGU
        const isClassStarted = (() => {
          const now = new Date();
          const [sh = '00', sm = '00'] = (selectedClass.start || '00:00').split(':');
          const startDateTime = new Date(yr, parseInt(m, 10) - 1, parseInt(d, 10), parseInt(sh, 10), parseInt(sm), 0);
          return now >= startDateTime;
        })();

        // REGUŁA: PO ROZPOCZĘCIU TRENINGU TRENER NIE MOŻE WYPISAĆ UCZESTNIKA (ADMIN MOŻE ZAWSZE)
        const canUnregister = appRole === 'admin' || (appRole === 'trener' && !isClassStarted);

        return (
          <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm overflow-y-auto">
            <div className="bg-slate-100 border border-sky-200 rounded-3xl max-w-5xl w-full p-6 shadow-2xl space-y-6 my-8 max-h-[90vh] overflow-y-auto relative">
              
              {/* Nagłówek ze szczegółami zajęć */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between bg-white px-6 py-4 rounded-2xl border border-sky-200 shadow-sm gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="text-base font-black text-sky-950 uppercase tracking-wide">
                      🏋️ {selectedClass.title}
                    </span>
                    <span className="bg-sky-100 text-sky-900 font-mono font-bold text-xs px-2.5 py-0.5 rounded-lg border border-sky-200">
                      ⏱ {selectedClass.start} - {selectedClass.end} ({durationDisplay})
                    </span>
                    {isClassStarted && (
                      <span className="bg-amber-100 text-amber-900 border border-amber-300 font-black text-[10px] px-2 py-0.5 rounded-lg uppercase">
                        Trening w toku / odbyty
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-bold text-slate-500 flex items-center gap-2">
                    <span>📅 {fullDateDisplay}</span>
                    <span>•</span>
                    <span>Prowadzący: <strong>{selectedClass.trainer || 'Brak trenera'}</strong></span>
                  </div>
                </div>

                <div className="flex items-center gap-3 self-end sm:self-auto">
                  <span className={`px-3 py-1.5 rounded-xl text-xs font-black border ${
                    isFull ? 'bg-rose-100 text-rose-900 border-rose-200' : 'bg-sky-100 text-sky-900 border-sky-200'
                  }`}>
                    👥 {glownaNieposortowana.length}/{limitZajec}
                  </span>
                  <button
                    onClick={() => setSelectedClass(null)}
                    className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center font-bold transition-colors cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Opis zaprogramowanej jednostki */}
              {selectedClass.programmedWorkout && (
                <div className="bg-gradient-to-r from-amber-500/10 via-amber-400/5 to-white border-2 border-amber-300 rounded-2xl p-4 shadow-sm space-y-1.5 animate-in fade-in">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-amber-950 uppercase tracking-wider flex items-center gap-2">
                      <span className="text-base">🏋️</span>
                      <span>Plan jednostki: {selectedClass.programmedWorkout.workout.tytul}</span>
                    </span>
                    <span className="bg-amber-400 text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-md uppercase tracking-wider shadow-xs">
                      Trening #{selectedClass.programmedWorkout.index} z {selectedClass.programmedWorkout.total}
                    </span>
                  </div>
                  {selectedClass.programmedWorkout.workout.opis ? (
                    <p className="text-xs font-medium text-slate-700 whitespace-pre-wrap leading-relaxed pt-1">
                      {selectedClass.programmedWorkout.workout.opis}
                    </p>
                  ) : (
                    <p className="text-[11px] italic text-slate-400">
                      Brak szczegółowego opisu dla tej jednostki treningowej.
                    </p>
                  )}
                </div>
              )}

              {/* Główna lista zapisanych */}
              <div className="space-y-3">
                <h4 className="font-black text-xs text-slate-500 uppercase tracking-wider">Główna lista uczestników</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {listaGlowna.map((osobaZapisana) => {
                    const osoba = klienciList.find(c => c.id === (osobaZapisana.klient_id || osobaZapisana.id)) || osobaZapisana;
                    const prawdziweZapisy = getPrawdziweAktywneZapisy(osoba.id);
                    const stanPortfelaStr = String(osoba.wallet || '0').replace(/[^0-9.-]+/g, '');
                    const stanPortfela = parseFloat(stanPortfelaStr) || 0;
                    let portfelColorClass = 'text-slate-500';
                    if (stanPortfela > 0) {
                      portfelColorClass = 'text-emerald-600 font-bold';
                    } else if (stanPortfela < 0) {
                      portfelColorClass = 'text-rose-600 font-bold';
                    }

                    const isThisUserMe = currentUser && String(osoba.id) === String(currentUser.id);
                    const canSeeThisPersonDetails = canManageClass || isThisUserMe;
                    const displayName = canSeeThisPersonDetails
                      ? `${osoba.firstName} ${osoba.lastName}`
                      : `${osoba.firstName} ${osoba.lastName ? osoba.lastName.charAt(0) + '.' : ''}`;

                    const hasBirthdayToday = isBirthdayOnDate(osoba.birthDate || osoba.Urodziny, selectedClass.displayDate, selectedClass.isoDate);

                    const isMedicover = (osoba.pass || '').toUpperCase().includes('MEDICOVER') ||
                      (osoba.karnetyKlubowicza || []).some((k: any) => (k.nazwa || '').toUpperCase().includes('MEDICOVER'));

                    const isAttendanceMarked = !!(osobaZapisana.obecny || osobaZapisana.nieobecny);

                    return (
                      <div 
                        key={osoba.id} 
                        className={`rounded-2xl p-4 shadow-sm relative flex flex-col justify-between space-y-3 transition-all ${
                          canManageClass && isMedicover
                            ? 'bg-gradient-to-br from-emerald-50 via-white to-sky-50 border-2 border-emerald-500 ring-2 ring-emerald-300/60 shadow-md'
                            : isAttendanceMarked
                            ? 'bg-slate-50/70 border border-slate-200 opacity-90'
                            : 'bg-white border border-sky-200'
                        }`}
                      >
                        {canManageClass && isMedicover && (
                          <div className="bg-emerald-500 text-slate-950 font-black text-[10px] px-3 py-1 rounded-xl uppercase tracking-wider flex items-center justify-between shadow-xs border border-emerald-400">
                            <span className="flex items-center gap-1.5">
                              <span className="animate-bounce">📱</span> SKANUJ KOD QR MEDICOVER
                            </span>
                            <span className="bg-slate-950 text-emerald-300 px-1.5 py-0.2 rounded font-mono text-[9px]">
                              MEDICOVER
                            </span>
                          </div>
                        )}

                        <div className="flex items-start justify-between">
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h4 className="font-black text-slate-900 text-sm">{displayName}</h4>
                              {hasBirthdayToday && (
                                <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black px-2 py-0.5 rounded-full flex items-center gap-1 shadow-sm" title="Dzisiaj ma urodziny!">
                                  🎂 <span>Urodziny!</span>
                                </span>
                              )}
                            </div>
                            {canSeeThisPersonDetails && (
                              <div className="text-[11px] text-slate-500 mt-1 space-y-0.5">
                                <div>
                                  <span className="font-bold text-slate-700">KARNET:</span>{' '}
                                  <span className={isMedicover ? 'font-black text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded' : ''}>
                                    {osoba.pass || 'OPEN'}
                                  </span>
                                </div>
                                <div><span className="font-bold text-slate-700">WAŻNOŚĆ:</span> {osoba.expiresDate || '2026-09-01'}</div>
                                <div>aktywne zapisy: <strong className="text-sky-900">{prawdziweZapisy}</strong></div>
                                <div>
                                  <span className="font-bold text-slate-700">PORTFEL:</span>{' '}
                                  <span className={portfelColorClass}>{osoba.wallet || '0.00 PLN'}</span>
                                </div>
                                {osoba.blokadaDo && osoba.blokadaDo >= todayStr && (
                                  <div className="text-rose-600 font-bold mt-1 bg-rose-50 p-1.5 rounded border border-rose-100">
                                    ⚠️ {osoba.powodBlokady || `Blokada zapisów do ${osoba.blokadaDo}`}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                          <div className={`w-24 h-24 sm:w-28 sm:h-28 rounded-full overflow-hidden flex items-center justify-center font-bold text-5xl shrink-0 shadow-sm ${
                            isMedicover ? 'bg-emerald-100 border-4 border-emerald-500 text-emerald-900' : 'bg-sky-100 border-2 border-amber-500 text-sky-900'
                          }`}>
                            {osoba.avatarUrl ? (
                              <img src={osoba.avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                            ) : (
                              '👤'
                            )}
                          </div>
                        </div>

                        {/* Obsługa obecności przez Trenera / Admina */}
                        {canManageClass && (
                          <div className="flex items-center justify-end gap-2 border-t border-sky-100 pt-3 text-xs w-full">
                            {(!osobaZapisana.nieobecny) && (
                              <label className={`flex items-center gap-2 px-3 py-2 rounded-xl border font-black uppercase tracking-wider text-[10px] cursor-pointer transition-all shadow-sm ${
                                osobaZapisana.obecny ? 'bg-emerald-100 border-emerald-400 text-emerald-800 ring-2 ring-emerald-200' : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-white hover:border-emerald-300 hover:text-emerald-600'
                              }`}>
                                <input
                                  type="checkbox"
                                  checked={osobaZapisana.obecny ?? false}
                                  onChange={() => toggleObecny(osoba.id)}
                                  className="hidden"
                                />
                                {osobaZapisana.obecny ? '✅ OBECNY' : 'OBECNY'}
                              </label>
                            )}

                            {(!osobaZapisana.obecny) && (
                              <label className={`flex items-center gap-2 px-3 py-2 rounded-xl border font-black uppercase tracking-wider text-[10px] cursor-pointer transition-all shadow-sm ${
                                osobaZapisana.nieobecny ? 'bg-amber-100 border-amber-400 text-amber-800 ring-2 ring-amber-200' : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-white hover:border-amber-300 hover:text-amber-600'
                              }`}>
                                <input
                                  type="checkbox"
                                  checked={osobaZapisana.nieobecny ?? false}
                                  onChange={() => toggleNieobecnyAction(osobaZapisana, osoba)}
                                  className="hidden"
                                />
                                {osobaZapisana.nieobecny ? '🚫 NIEOBECNY' : 'NIEOBECNY'}
                              </label>
                            )}

                            {(!osobaZapisana.obecny && !osobaZapisana.nieobecny && canUnregister) && (
                              <button
                                onClick={() => { setBlokadaZapisow(false); setClientToUnregister(osoba); }}
                                className="px-3 py-2 text-rose-500 hover:text-rose-700 bg-slate-50 hover:bg-rose-50 font-black uppercase tracking-wider text-[10px] rounded-xl border border-slate-200 hover:border-rose-200 transition-all shadow-sm cursor-pointer"
                              >
                                WYPISZ
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {listaGlowna.length === 0 && (
                  <div className="bg-white border border-sky-200 rounded-2xl p-8 text-center text-slate-400 font-medium text-xs">
                    Brak uczestników na głównej liście.
                  </div>
                )}
              </div>

              {/* Lista rezerwowa (Krzesełko) */}
              {listaKrzesełko.length > 0 && (
                <div className="space-y-3 pt-4 border-t border-sky-200">
                  <h4 className="font-black text-xs text-blue-900 uppercase tracking-wider flex items-center gap-2">
                    <span>🪑</span> Lista rezerwowa (Krzesełko) - {listaKrzesełko.length} osób
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {listaKrzesełko.map((osobaZapisana, idx) => {
                      const osoba = klienciList.find(c => c.id === (osobaZapisana.klient_id || osobaZapisana.id)) || osobaZapisana;
                      const prawdziweZapisy = getPrawdziweAktywneZapisy(osoba.id);
                      const stanPortfelaStr = String(osoba.wallet || '0').replace(/[^0-9.-]+/g, '');
                      const stanPortfela = parseFloat(stanPortfelaStr) || 0;
                      let portfelColorClass = 'text-slate-500';
                      if (stanPortfela > 0) {
                        portfelColorClass = 'text-emerald-600 font-bold';
                      } else if (stanPortfela < 0) {
                        portfelColorClass = 'text-rose-600 font-bold';
                      }

                      const isThisUserMe = currentUser && String(osoba.id) === String(currentUser.id);
                      const canSeeThisPersonDetails = canManageClass || isThisUserMe;
                      const displayName = canSeeThisPersonDetails
                        ? `${osoba.firstName} ${osoba.lastName}`
                        : `${osoba.firstName} ${osoba.lastName ? osoba.lastName.charAt(0) + '.' : ''}`;

                      const hasBirthdayToday = isBirthdayOnDate(osoba.birthDate || osoba.Urodziny, selectedClass.displayDate, selectedClass.isoDate);
                      const cutoffMin = osobaZapisana.waitlist_cutoff_minutes || 30;

                      const isMedicover = (osoba.pass || '').toUpperCase().includes('MEDICOVER') ||
                        (osoba.karnetyKlubowicza || []).some((k: any) => (k.nazwa || '').toUpperCase().includes('MEDICOVER'));

                      return (
                        <div 
                          key={osoba.id} 
                          className={`rounded-2xl p-4 shadow-sm relative flex flex-col justify-between space-y-3 transition-all ${
                            canManageClass && isMedicover
                              ? 'bg-gradient-to-br from-emerald-50 via-white to-blue-50 border-2 border-emerald-500 ring-2 ring-emerald-300/60 shadow-md'
                              : 'bg-blue-50/50 border border-blue-200'
                          }`}
                        >
                          {canManageClass && isMedicover && (
                            <div className="bg-emerald-500 text-slate-950 font-black text-[10px] px-3 py-1 rounded-xl uppercase tracking-wider flex items-center justify-between shadow-xs border border-emerald-400">
                              <span className="flex items-center gap-1.5">
                                <span className="animate-bounce">📱</span> SKANUJ KOD QR MEDICOVER
                              </span>
                              <span className="bg-slate-950 text-emerald-300 px-1.5 py-0.2 rounded font-mono text-[9px]">
                                MEDICOVER
                              </span>
                            </div>
                          )}
                          <div className="flex items-start justify-between">
                            <div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h4 className="font-black text-slate-900 text-sm">{displayName}</h4>
                                <span className="bg-blue-200 text-blue-900 text-[10px] font-black px-2 py-0.5 rounded">
                                  #{idx + 1}
                                </span>
                                {hasBirthdayToday && (
                                  <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black px-2 py-0.5 rounded-full flex items-center gap-1 shadow-sm" title="Dzisiaj ma urodziny!">
                                    🎂 <span>Urodziny!</span>
                                  </span>
                                )}
                              </div>
                              {canSeeThisPersonDetails && (
                                <div className="text-[11px] text-slate-500 mt-1 space-y-0.5">
                                  <div>
                                    <span className="font-bold text-slate-700">KARNET:</span>{' '}
                                    <span className={isMedicover ? 'font-black text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded' : ''}>
                                      {osoba.pass || 'OPEN'}
                                    </span>
                                  </div>
                                  <div><span className="font-bold text-slate-700">WAŻNOŚĆ:</span> {osoba.expiresDate || '2026-09-01'}</div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-bold text-slate-700">LIMIT WYPISU:</span> 
                                    <strong className="text-blue-900">{cutoffMin >= 60 ? `${cutoffMin / 60}h` : `${cutoffMin} min`} przed startem</strong>
                                    {isThisUserMe && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditWaitlistTarget(osoba);
                                          setEditWaitlistCutoff(cutoffMin);
                                          setIsEditWaitlistModalOpen(true);
                                        }}
                                        className="text-[10px] bg-blue-200 hover:bg-blue-300 text-blue-950 font-bold px-1.5 py-0.2 rounded cursor-pointer transition-colors"
                                        title="Zmień czas gotowości bez utraty kolejki"
                                      >
                                        Zmień ✏️
                                      </button>
                                    )}
                                  </div>
                                  <div>aktywne zapisy: <strong className="text-sky-900">{prawdziweZapisy}</strong></div>
                                  <div>
                                    <span className="font-bold text-slate-700">PORTFEL:</span>{' '}
                                    <span className={portfelColorClass}>{osoba.wallet || '0.00 PLN'}</span>
                                  </div>
                                </div>
                              )}
                            </div>
                            <div className={`w-24 h-24 sm:w-28 sm:h-28 rounded-full overflow-hidden flex items-center justify-center font-bold text-5xl shrink-0 shadow-sm ${
                              isMedicover ? 'bg-emerald-100 border-4 border-emerald-500 text-emerald-900' : 'bg-blue-100 border-2 border-blue-500 text-blue-900'
                            }`}>
                              {osoba.avatarUrl ? (
                                <img src={osoba.avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                              ) : (
                                '🪑'
                              )}
                            </div>
                          </div>
                          {canManageClass && (
                            <div className="flex items-center justify-between border-t border-blue-100 pt-3 text-xs">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditWaitlistTarget(osoba);
                                  setEditWaitlistCutoff(cutoffMin);
                                  setIsEditWaitlistModalOpen(true);
                                }}
                                className="font-bold text-blue-800 hover:text-blue-950 text-[11px] underline cursor-pointer"
                              >
                                Wypis: {cutoffMin >= 60 ? `${cutoffMin / 60}h` : `${cutoffMin}m`} przed (Edytuj ✏️)
                              </button>
                              {canUnregister && (
                                <button
                                  onClick={() => setClientToUnregister(osoba)}
                                  className="text-rose-600 hover:text-rose-800 font-bold uppercase tracking-wider text-[11px] cursor-pointer"
                                >
                                  WYPISZ
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              {/* Dolny pasek zapisu */}
              {['klubowicz', 'trener'].includes(appRole) && !canManageClass ? (
                <div className="pt-2">
                  {!isUserSignedUp ? (
                    (() => {
                      const wVal = parseFloat(String(currentUser?.wallet || currentUser?.Portfel || '0').replace(/[^0-9.-]+/g, "")) || 0;
                      if (wVal < 0) {
                        return (
                          <div className="w-full bg-rose-50 border border-rose-200 text-rose-800 font-black py-3.5 rounded-2xl text-xs uppercase tracking-wider text-center shadow-sm">
                            💸 Zablokowane: Ureguluj portfel ({currentUser.wallet || currentUser.Portfel})
                          </div>
                        );
                      }
                      const hasActivePass = currentUser?.karnetyKlubowicza?.length > 0;
                      
                      const now = new Date();
                      const todayDateOnly = now.toISOString().split('T')[0];
                      const calcClassDateStr = selectedClass.isoDate || (() => {
                        let d = 1, m = 1;
                        if (selectedClass.displayDate && selectedClass.displayDate.includes('/')) {
                          [d, m] = selectedClass.displayDate.split('/').map(Number);
                        }
                        const yr = selectedWeekDate ? selectedWeekDate.getFullYear() : now.getFullYear();
                        return `${yr}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                      })();

                      const hasValidPassOnClassDate = hasActivePass && currentUser.karnetyKlubowicza.some((k: any) =>
                        isPassValidForClassDate(k, calcClassDateStr, todayDateOnly)
                      );

                      const allowsThisClass = hasValidPassOnClassDate && (currentUser.karnetyKlubowicza.some((k: any) =>
                        isPassValidForClassDate(k, calcClassDateStr, todayDateOnly) &&
                        checkPassAllowsClass(k, selectedClass.title, dostepneKarnety)
                      ) || !!dostepObejmujeZajecia(currentUser, selectedClass.title, calcClassDateStr));

                      if (appRole === 'klubowicz' && hasActivePass && !hasValidPassOnClassDate) {
                        const futurePass = currentUser.karnetyKlubowicza.find((k: any) => {
                          const pStart = getPassStartDate(k);
                          return pStart && calcClassDateStr < pStart;
                        });

                        return (
                          <div className="w-full bg-amber-50 border border-amber-300 text-amber-950 font-black py-3.5 rounded-2xl text-xs uppercase tracking-wider text-center shadow-sm space-y-1">
                            <div>
                              ⚠️ {futurePass
                                ? `Twój karnet "${futurePass.nazwa}" zaczyna obowiązywać dopiero od ${getPassStartDate(futurePass)}`
                                : 'Twój karnet wygasa przed terminem tych zajęć'}
                            </div>
                            <div className="text-[10px] font-medium text-amber-800 lowercase first-letter:uppercase">
                              {futurePass
                                ? `Trening odbywa się ${calcClassDateStr}. Zapis na te zajęcia będzie dostępny od dnia aktywacji karnetu.`
                                : `Trening odbywa się ${calcClassDateStr}, a Twój karnet wygasa wcześniej. Przedłuż karnet w zakładce Karnety, aby się zapisać.`}
                            </div>
                          </div>
                        );
                      }

                      if (appRole === 'klubowicz' && hasValidPassOnClassDate && !allowsThisClass) {
                        const activePassesOnDate = currentUser.karnetyKlubowicza.filter((k: any) =>
                          isPassValidForClassDate(k, calcClassDateStr, todayDateOnly)
                        );
                        const futureOpenPass = currentUser.karnetyKlubowicza.find((k: any) => {
                          const pStart = getPassStartDate(k);
                          return pStart && calcClassDateStr < pStart && checkPassAllowsClass(k, selectedClass.title, dostepneKarnety);
                        });

                        return (
                          <div className="w-full bg-amber-50 border border-amber-300 text-amber-950 font-black py-3.5 rounded-2xl text-xs uppercase tracking-wider text-center shadow-sm space-y-1">
                            <div>⚠️ Twój karnet nie upoważnia do zapisu na te zajęcia</div>
                            <div className="text-[10px] font-medium text-amber-800 lowercase first-letter:uppercase">
                              {futureOpenPass && activePassesOnDate.length > 0
                                ? `W dniu ${calcClassDateStr} obowiązuje Twój obecny karnet ("${activePassesOnDate[0].nazwa}"). Karnet "${futureOpenPass.nazwa}" zacznie obowiązywać od ${getPassStartDate(futureOpenPass)}.`
                                : 'Wybierz inny karnet obejmujący te zajęcia w zakładce Karnety.'}
                            </div>
                          </div>
                        );
                      }

                      return (
                        <button
                          onClick={handleKlubowiczZapiszSie}
                          disabled={isSubmittingBooking}
                          className={`w-full font-black py-3.5 rounded-2xl text-xs uppercase tracking-wider shadow-sm transition-colors cursor-pointer ${
                            isSubmittingBooking
                              ? 'bg-slate-400 text-white cursor-not-allowed'
                              : isFull
                              ? 'bg-blue-600 hover:bg-blue-700 text-white'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          }`}
                        >
                          {isSubmittingBooking 
                            ? 'Przetwarzanie zapisu...' 
                            : isFull 
                            ? '🪑 Zapisz się na listę rezerwową (Krzesełko)' 
                            : '✅ Zapisz się na zajęcia'}
                        </button>
                      );
                    })()
                  ) : (
                    <button
                      onClick={handleKlubowiczWypiszSie}
                      disabled={isSubmittingBooking}
                      className={`w-full bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-black py-3.5 rounded-2xl text-xs uppercase tracking-wider shadow-sm transition-colors cursor-pointer ${
                        isSubmittingBooking ? 'opacity-50 cursor-not-allowed' : ''
                      }`}
                    >
                      ❌ Wypisz się z zajęć
                    </button>
                  )}
                </div>
              ) : (
                <div className="bg-white border border-sky-200 rounded-2xl p-4 space-y-3">
                  {!isSearchingClient ? (
                    <button
                      onClick={() => setIsSearchingClient(true)}
                      disabled={isSubmittingBooking}
                      className={`w-full font-black py-3 rounded-xl text-xs transition-colors flex items-center justify-center gap-2 shadow-sm uppercase tracking-wider cursor-pointer ${
                        isFull
                          ? 'bg-blue-600 hover:bg-blue-700 text-white'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                      }`}
                    >
                      <span>{isFull ? '🪑' : '👤+'}</span>
                      {isFull ? 'ZAPISZ NA KRZESEŁKO' : 'ZAPISZ KOLEJNEGO KLIENTA'}
                    </button>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-xs text-sky-950 uppercase">
                          {isFull ? 'Wyszukaj klubowicza na krzesełko:' : 'Wyszukaj klubowicza z bazy:'}
                        </span>
                        <button onClick={() => setIsSearchingClient(false)} className="text-slate-400 hover:text-slate-700 text-xs font-bold cursor-pointer">Anuluj</button>
                      </div>
                      <input
                        type="text"
                        autoFocus
                        placeholder="Wpisz imię, nazwisko lub email..."
                        value={searchClientQuery}
                        onChange={(e) => setSearchClientQuery(e.target.value)}
                        className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 focus:outline-none focus:border-sky-500"
                      />
                      {searchClientQuery.trim().length > 0 && (
                        <div className="bg-white border border-sky-200 rounded-xl max-h-48 overflow-y-auto shadow-md divide-y divide-sky-50">
                          {filteredSuggestions.length > 0 ? (
                            filteredSuggestions.map((klient) => (
                              <div
                                key={klient.id}
                                onClick={() => !isSubmittingBooking && handleZapiszKlientaDoZajec(klient)}
                                className={`px-3.5 py-2.5 hover:bg-sky-50 cursor-pointer flex items-center justify-between text-xs transition-colors ${
                                  isSubmittingBooking ? 'opacity-50 pointer-events-none' : ''
                                }`}
                              >
                                <div>
                                  <span className="font-bold text-slate-900">{klient.firstName} {klient.lastName}</span>
                                  <span className="text-slate-400 ml-2">({klient.email || 'brak emaila'})</span>
                                  {klient.blokadaDo && klient.blokadaDo >= todayStr && (
                                    <span className="block text-rose-600 font-bold text-[10px]">⚠️ Blokada do {klient.blokadaDo}</span>
                                  )}
                                </div>
                                <span className={`font-bold px-2 py-0.5 rounded text-[10px] ${isFull ? 'bg-blue-100 text-blue-800' : 'bg-emerald-100 text-emerald-800'}`}>
                                  {isFull ? '🪑 Krzesełko +' : 'Wybierz +'}
                                </span>
                              </div>
                            ))
                          ) : (
                            <div className="p-4 text-center text-xs text-slate-400">
                              Brak wyników. Dodaj najpierw klienta w zakładce „Klienci”.
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end pt-2 border-t border-sky-200 mt-2">
                <button
                  onClick={() => setSelectedClass(null)}
                  className="bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold px-6 py-2.5 rounded-xl text-xs transition-colors cursor-pointer"
                >
                  Zamknij
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: WYBÓR CZASU WYPISU Z LISTY REZERWOWEJ */}
      {isWaitlistModalOpen && selectedClass && (
        <div className="fixed inset-0 bg-slate-950/70 z-[70] flex items-center justify-center p-4 backdrop-blur-md animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">🪑</span>
                <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">Zapis na listę rezerwową</h3>
              </div>
              <button onClick={() => setIsWaitlistModalOpen(false)} className="text-slate-400 font-bold hover:text-slate-700 cursor-pointer">✕</button>
            </div>
            <div className="space-y-4 text-xs">
              <div className="bg-sky-50 border border-sky-200/80 rounded-2xl p-4 text-slate-700 leading-relaxed">
                <p className="font-bold text-sky-950 mb-1">Na ile przed rozpoczęciem treningu system ma Cię automatycznie wypisać?</p>
                <p className="text-[11px] text-slate-500">
                  Jeśli przed wybranym czasem nie zwolni się miejsce na liście głównej, system automatycznie wypisze Cię z krzesełka i zwróci wejście na karnet.
                </p>
              </div>

              <div className="space-y-2">
                <label className="font-black text-slate-700 uppercase tracking-wider text-[10px] block">Wybierz czas gotowości / dojazdu:</label>
                <div className="grid grid-cols-1 gap-2">
                  {[
                    { minutes: 30, label: '30 minut przed startem', desc: 'Szybki dojazd' },
                    { minutes: 45, label: '45 minut przed startem', desc: 'Standardowy czas' },
                    { minutes: 60, label: '1 godzina (60 min) przed startem', desc: 'Optymalny czas' },
                    { minutes: 90, label: '1,5 godziny (90 min) przed startem', desc: 'Większy zapas' },
                    { minutes: 120, label: '2 godziny (120 min) przed startem', desc: 'Maksymalny zapas' },
                  ].map((option) => (
                    <label
                      key={option.minutes}
                      className={`flex items-center justify-between p-3 rounded-2xl border cursor-pointer transition-all ${
                        selectedWaitlistCutoff === option.minutes
                          ? 'bg-sky-100/70 border-sky-500 ring-2 ring-sky-200'
                          : 'bg-slate-50/50 border-slate-200 hover:bg-sky-50/40 hover:border-sky-300'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="radio"
                          name="waitlistCutoff"
                          value={option.minutes}
                          checked={selectedWaitlistCutoff === option.minutes}
                          onChange={() => setSelectedWaitlistCutoff(option.minutes)}
                          className="w-4 h-4 accent-sky-600 cursor-pointer"
                        />
                        <span className="font-bold text-slate-800 text-xs">{option.label}</span>
                      </div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{option.desc}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="pt-3 flex justify-end gap-2 border-t border-sky-100">
                <button
                  type="button"
                  onClick={() => setIsWaitlistModalOpen(false)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer"
                >
                  Anuluj
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmWaitlistSignup(selectedWaitlistCutoff)}
                  disabled={isSubmittingBooking}
                  className={`bg-blue-600 hover:bg-blue-700 text-white font-black px-6 py-2.5 rounded-xl uppercase tracking-wider shadow-sm transition-colors cursor-pointer ${
                    isSubmittingBooking ? 'opacity-50 cursor-not-allowed' : ''
                  }`}
                >
                  {isSubmittingBooking ? 'Zapisywanie...' : 'Potwierdź krzesełko'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: EDYCJA CZASU WYPISU Z LISTY REZERWOWEJ */}
      {isEditWaitlistModalOpen && editWaitlistTarget && (
        <div className="fixed inset-0 bg-slate-950/70 z-[70] flex items-center justify-center p-4 backdrop-blur-md animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-blue-200">
            <div className="flex items-center justify-between border-b border-blue-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">⏱️</span>
                <h3 className="font-black text-sm text-blue-950 uppercase tracking-wider">Zmień czas gotowości</h3>
              </div>
              <button onClick={() => { setIsEditWaitlistModalOpen(false); setEditWaitlistTarget(null); }} className="text-slate-400 font-bold hover:text-slate-700 cursor-pointer">✕</button>
            </div>
            <div className="space-y-4 text-xs">
              <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 text-slate-700 leading-relaxed">
                <p className="font-bold text-blue-950 mb-1">
                  Uczestnik: {editWaitlistTarget.firstName} {editWaitlistTarget.lastName}
                </p>
                <p className="text-[11px] text-slate-500">
                  Zmiana czasu gotowości <strong>nie zmienia</strong> kolejności na liście rezerwowej.
                </p>
              </div>

              <div className="space-y-2">
                <label className="font-black text-slate-700 uppercase tracking-wider text-[10px] block">Nowy czas gotowości / dojazdu:</label>
                <div className="grid grid-cols-1 gap-2">
                  {[
                    { minutes: 30, label: '30 minut przed startem', desc: 'Szybki dojazd' },
                    { minutes: 45, label: '45 minut przed startem', desc: 'Standardowy czas' },
                    { minutes: 60, label: '1 godzina (60 min) przed startem', desc: 'Optymalny czas' },
                    { minutes: 90, label: '1,5 godziny (90 min) przed startem', desc: 'Większy zapas' },
                    { minutes: 120, label: '2 godziny (120 min) przed startem', desc: 'Maksymalny zapas' },
                  ].map((option) => (
                    <label
                      key={option.minutes}
                      className={`flex items-center justify-between p-3 rounded-2xl border cursor-pointer transition-all ${
                        editWaitlistCutoff === option.minutes
                          ? 'bg-blue-100/70 border-blue-500 ring-2 ring-blue-200'
                          : 'bg-slate-50/50 border-slate-200 hover:bg-blue-50/40 hover:border-blue-300'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="radio"
                          name="editWaitlistCutoffRadio"
                          value={option.minutes}
                          checked={editWaitlistCutoff === option.minutes}
                          onChange={() => setEditWaitlistCutoff(option.minutes)}
                          className="w-4 h-4 accent-blue-600 cursor-pointer"
                        />
                        <span className="font-bold text-slate-800 text-xs">{option.label}</span>
                      </div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{option.desc}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-blue-100">
                <button
                  type="button"
                  onClick={() => { setIsEditWaitlistModalOpen(false); setEditWaitlistTarget(null); }}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer"
                >
                  Anuluj
                </button>
                <button
                  type="button"
                  onClick={() => handleUpdateWaitlistCutoff(editWaitlistCutoff)}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-black px-6 py-2.5 rounded-xl uppercase tracking-wider shadow-sm transition-colors cursor-pointer"
                >
                  Zapisz zmianę
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: AKCJE KLUBOWICZA W TABELI */}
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
            <div className="space-y-2">
              <div className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Klubowicz</div>
              <div className="grid grid-cols-2 gap-2 text-xs font-bold text-slate-700 text-center">
                <button onClick={() => { openProfile(tableActionClient); setTableActionClient(null); }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">✏️</span> Edytuj
                </button>
                <button onClick={() => { showToast("Wysłano link do resetu hasła.", 'info'); }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">🔑</span> Resetuj hasło
                </button>
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex justify-between items-center text-xs">
                <div className="text-[10px] font-black text-slate-400 uppercase tracking-wider">{tableActionClient.karnetyKlubowicza && tableActionClient.karnetyKlubowicza.length > 0 ? tableActionClient.karnetyKlubowicza.map((k:any)=>k.nazwa).join(', ') : 'Brak karnetu'}</div>
                <div className="bg-slate-100 px-3 py-1 rounded-xl text-slate-700 font-semibold whitespace-nowrap">
                  <div>Ważny do: {tableActionClient.karnetyKlubowicza && tableActionClient.karnetyKlubowicza.length > 0 ? tableActionClient.karnetyKlubowicza[0].waznyDo : '-'}</div>
                  <div className="text-[10px] text-slate-500">Cena: {tableActionClient.price || '0.00 PLN'}</div>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs font-bold text-slate-700 text-center">
                <button onClick={() => { 
                  openProfile(tableActionClient); 
                  if (jestUmowa(tableActionClient.karnetyKlubowicza?.[0])) {
                    otworzOplateRaty(tableActionClient, tableActionClient.karnetyKlubowicza[0]);
                  } else if(tableActionClient.karnetyKlubowicza?.length > 0) {
                    const pass = tableActionClient.karnetyKlubowicza[0];
                    setExtendPassTarget(pass);
                    setExtendSelectedNewPassName(pass.nazwa);
                    const defK = dostepneKarnety.find(k => k.nazwa === pass.nazwa);
                    const isContract = isContractPass(pass) || isContractPass(defK);
                    if (isContract) {
                      setExtendNewDate(getContractEndOfMonthDate(pass.waznyDo));
                    } else {
                      const curDate = (pass.waznyDo ? new Date(pass.waznyDo) : new Date());
                      curDate.setMonth(curDate.getMonth() + 1);
                      setExtendNewDate(curDate.toISOString().split('T')[0]);
                    }
                    setIsExtendPassModalOpen(true); 
                  } else {
                    setIsExtendPassModalOpen(true); 
                  }
                  setTableActionClient(null); 
                }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  {jestUmowa(tableActionClient.karnetyKlubowicza?.[0])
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
              <div className="grid grid-cols-2 gap-2 text-xs font-bold text-rose-800 text-center">
                <button onClick={handleDeactivateClient} className="p-3 bg-rose-50 hover:bg-rose-100 rounded-2xl border border-rose-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">🔒</span> Dezaktywuj
                </button>
                <button onClick={() => handleDeleteClient(tableActionClient.id)} className="p-3 bg-rose-50 hover:bg-rose-100 rounded-2xl border border-rose-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">🗑️</span> Całkowicie usuń konto
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: PROFIL KLUBOWICZA */}
      {profileClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-end backdrop-blur-sm animate-in fade-in">
          <div className="bg-white w-full max-w-4xl h-full shadow-2xl flex flex-col overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-white sticky top-0 z-20">
              <button onClick={() => setProfileClient(null)} className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center font-bold text-slate-700 cursor-pointer">✕</button>
              <div className="flex items-center gap-3">
                <button onClick={() => setIsWalletHistoryOpen(true)} className="bg-slate-100 hover:bg-slate-200 text-slate-800 px-3.5 py-1.5 rounded-xl text-xs font-bold border border-slate-200 cursor-pointer whitespace-nowrap">🕒 LOGI UŻYTKOWNIKA</button>
              </div>
            </div>
            <div className="p-6 space-y-8 flex-1">
              <div className="flex justify-between items-start gap-6 bg-slate-50/70 border border-slate-200 rounded-2xl p-6">
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <h2 className="text-xl font-black text-slate-900 whitespace-nowrap">{profileClient.firstName} {profileClient.lastName}</h2>
                  </div>
                  <div className="text-xs text-slate-600 space-y-1 pt-2">
                    <div><span className="font-semibold">Telefon:</span> <span className="whitespace-nowrap">{profileClient.phone ? profileClient.phone : 'Nie podano'}</span></div>
                    <div><span className="font-semibold">Email:</span> <span className="whitespace-nowrap">{profileClient.email ? profileClient.email : 'Nie podano'}</span></div>
                    <div><span className="font-semibold">Płeć:</span> <span className="whitespace-nowrap">{profileClient.gender ? profileClient.gender : 'Nie podano'}</span></div>
                    <div><span className="font-semibold">Urodziny:</span> <span className="whitespace-nowrap">{profileClient.birthDate ? profileClient.birthDate : 'Nie podano'}</span></div>
                  </div>
                </div>
                <div className="flex flex-col items-center gap-2">
                  <div className="w-28 h-28 rounded-full bg-slate-900 text-white font-black flex items-center justify-center text-3xl overflow-hidden border-2 border-sky-300 shadow-md">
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
                </div>
              </div>
              {/* Karnety klubowicza */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-black text-xs text-slate-500 uppercase tracking-wider whitespace-nowrap">Karnety klubowicza</h3>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <button
                        onClick={() => setIsGlobalPassMenuOpen(!isGlobalPassMenuOpen)}
                        className="w-10 h-10 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl border border-slate-200 flex items-center justify-center font-bold cursor-pointer shadow-sm"
                        title="Zarządzaj karnetem"
                      >
                        ✏️
                      </button>
                      {isGlobalPassMenuOpen && (
                        <div className="absolute right-0 mt-2 w-60 bg-white border border-slate-200 rounded-2xl shadow-2xl py-2 z-[70] text-xs">
                          <button onClick={() => {
                            if (jestUmowa(profileClient.karnetyKlubowicza?.[0])) {
                              otworzOplateRaty(profileClient, profileClient.karnetyKlubowicza[0]);
                            } else if(profileClient.karnetyKlubowicza?.length > 0) {
                              const pass = profileClient.karnetyKlubowicza[0];
                              setExtendPassTarget(pass);
                              setExtendSelectedNewPassName(pass.nazwa);
                              const defK = dostepneKarnety.find(k => k.nazwa === pass.nazwa);
                              const isContract = isContractPass(pass) || isContractPass(defK);
                              if (isContract) {
                                setExtendNewDate(getContractEndOfMonthDate(pass.waznyDo));
                              } else {
                                const curDate = (pass.waznyDo ? new Date(pass.waznyDo) : new Date());
                                curDate.setMonth(curDate.getMonth() + 1);
                                setExtendNewDate(curDate.toISOString().split('T')[0]);
                              }
                              setIsExtendPassModalOpen(true);
                            } else {
                              showToast("Brak aktywnego karnetu do przedłużenia.", 'info');
                            }
                            setIsGlobalPassMenuOpen(false);
                          }} className="w-full text-left px-4 py-2.5 text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2.5 cursor-pointer whitespace-nowrap">{jestUmowa(profileClient.karnetyKlubowicza?.[0]) ? '💳 Opłać ratę' : '🕒 Przedłuż karnet'}</button>
                          <button onClick={() => { showToast("Umowa została oznaczona jako wypowiedziana.", 'info'); setIsGlobalPassMenuOpen(false); }} className="w-full text-left px-4 py-2.5 text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2.5 cursor-pointer whitespace-nowrap">📄 Wypowiedz umowę</button>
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
                          <button onClick={() => { showToast("Wygenerowano link do płatności.", 'info'); setIsGlobalPassMenuOpen(false); }} className="w-full text-left px-4 py-2.5 text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2.5 cursor-pointer whitespace-nowrap">💳 Wygeneruj link do płatności</button>
                          <div className="border-t border-slate-100 my-1"></div>
                          <button onClick={() => { if(profileClient.karnetyKlubowicza?.length > 0) handleConfirmDeletePass(profileClient.karnetyKlubowicza[0].id); setIsGlobalPassMenuOpen(false); }} className="w-full text-left px-4 py-2.5 text-rose-600 hover:bg-rose-50 font-bold flex items-center gap-2.5 cursor-pointer whitespace-nowrap">🗑️ Usuń karnet</button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  {profileClient.karnetyKlubowicza && profileClient.karnetyKlubowicza.length > 0 ? (
                    [...profileClient.karnetyKlubowicza]
                      .sort((a: any, b: any) => (a.waznyDo || '9999-12-31').localeCompare(b.waznyDo || '9999-12-31'))
                      .map((karnet: any) => {
                        let isExpiring = false;
                        let isPending = karnet.statusTekst?.includes('Oczekujący');
                        const czyZawieszony = isPassCurrentlySuspended(karnet, todayStr);
                        const isContract = isContractPass(karnet);

                        if (!isPending && !isContract) {
                          if (karnet.waznyDo) {
                            const todayDate = new Date();
                            todayDate.setHours(0, 0, 0, 0);
                            const expDate = new Date(karnet.waznyDo);
                            expDate.setHours(0, 0, 0, 0);
                            const diffDays = Math.ceil((expDate.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
                            if (diffDays <= 5) {
                              isExpiring = true;
                            }
                          }
                          if (isQuantityPass(karnet) && karnet.pozostaloWejsc !== null && karnet.pozostaloWejsc !== undefined) {
                            if (karnet.pozostaloWejsc <= 2) {
                              isExpiring = true;
                            }
                          }
                        }
                        let statusColorClass = 'bg-emerald-100 text-emerald-800 border-emerald-200';
                        if (isPending) {
                          statusColorClass = 'bg-amber-100 text-amber-800 border-amber-200';
                        } else if (isExpiring) {
                          statusColorClass = 'bg-rose-100 text-rose-800 border-rose-200';
                        }

                        return (
                          <div key={karnet.id} className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3 relative">
                            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h4 className="font-black text-slate-900 text-base">{karnet.nazwa}</h4>
                                  {isContract && (
                                    <span className="bg-amber-100 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded border border-amber-300 uppercase">
                                      Umowa 12M • Rata {karnet.rata || '0/12'}
                                    </span>
                                  )}
                                  {karnet.blokadaDo && karnet.blokadaDo >= todayStr && (
                                    <span className="bg-rose-100 text-rose-800 text-xs font-black px-2.5 py-1 rounded border border-rose-200">
                                      ⚠️ Zablokowane: {karnet.blokadaOd ? `od ${karnet.blokadaOd} ` : ''}do {karnet.blokadaDo}
                                    </span>
                                  )}
                                  {czyZawieszony && (
                                    <span className="bg-amber-100 text-amber-900 text-xs font-black px-2.5 py-1 rounded border border-amber-200">
                                      ⏸️ ZAWIESZONE: OD {karnet.zawieszonyOd} {karnet.zawieszonyDo ? `DO ${karnet.zawieszonyDo}` : ''}
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className={`${statusColorClass} text-[11px] font-bold px-2.5 py-0.5 rounded-full border whitespace-nowrap`}>
                                    {karnet.statusTekst || `Ważny do: ${karnet.waznyDo}`}
                                  </span>
                                  <span className="bg-slate-100 text-slate-700 text-[11px] font-bold px-2.5 py-0.5 rounded-full border border-slate-200">
                                    Cena: {karnet.cena}
                                  </span>
                                  {isContract && (
                                    <span className="bg-sky-100 text-sky-900 text-[11px] font-bold px-2.5 py-0.5 rounded-full border border-sky-200">
                                      Pula: {karnet.contractSuspensionDaysLeft !== undefined ? karnet.contractSuspensionDaysLeft : 30} / 30 dni
                                    </span>
                                  )}
                                  {isQuantityPass(karnet) && karnet.pozostaloWejsc !== null && karnet.pozostaloWejsc !== undefined && (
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
                              <div className="flex items-center gap-2">
                                {czyZawieszony ? (
                                  <button
                                    onClick={() => handleOdwiesKarnet(karnet)}
                                    className="bg-emerald-50 hover:bg-emerald-100 text-emerald-800 px-3.5 py-2 rounded-xl text-xs font-bold border border-emerald-200 cursor-pointer shadow-sm whitespace-nowrap"
                                  >
                                    ▶️ ODWIEŚ KARNET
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
                                    className="bg-rose-50 hover:bg-rose-100 text-rose-800 px-3.5 py-2 rounded-xl text-xs font-bold border border-rose-200 cursor-pointer shadow-sm"
                                  >
                                    ⚙️ STATUS
                                  </button>
                                )}
                                <button
                                  onClick={() => {
                                    if (jestUmowa(karnet)) {
                                      otworzOplateRaty(profileClient, karnet);
                                      return;
                                    }
                                    setExtendPassTarget(karnet);
                                    setExtendSelectedNewPassName(karnet.nazwa);
                                    const defK = dostepneKarnety.find(k => k.nazwa === karnet.nazwa);
                                    const isContract = isContractPass(karnet) || isContractPass(defK);
                                    if (isContract) {
                                      setExtendNewDate(getContractEndOfMonthDate(karnet.waznyDo));
                                    } else {
                                      const curDate = (karnet.waznyDo ? new Date(karnet.waznyDo) : new Date());
                                      curDate.setMonth(curDate.getMonth() + 1);
                                      setExtendNewDate(curDate.toISOString().split('T')[0]);
                                    }
                                    setIsExtendPassModalOpen(true);
                                  }}
                                  className={jestUmowa(karnet)
                                    ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 px-3.5 py-2 rounded-xl text-xs font-bold border border-emerald-200 cursor-pointer shadow-sm"
                                    : "bg-sky-50 hover:bg-sky-100 text-sky-800 px-3.5 py-2 rounded-xl text-xs font-bold border border-sky-200 cursor-pointer shadow-sm"}
                                >
                                  {jestUmowa(karnet) ? '💳 Opłać ratę' : '🕒 Przedłuż'}
                                </button>
                                <button
                                  onClick={() => setEditingPassModal({ ...karnet })}
                                  className="w-10 h-10 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl border border-slate-200 flex items-center justify-center font-bold cursor-pointer shadow-sm"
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
              </div>

              {/* Dostępy dodatkowe (np. HYROX Kraków) – osobno od karnetów */}
              <div className="border-t border-slate-200 pt-4 mt-4">
                <DostepyDodatkowe
                  key={`dostepy-${profileClient.id}`}
                  klient={profileClient}
                  zajeciaGrafiku={[...zapisaneZajecia, ...jednorazoweZajecia]}
                  edycja={appRole === 'admin'}
                  onZapisz={async (lista) => {
                    const ok = await updateSupabaseClient({ ...profileClient, dostepy_dodatkowe: lista }, { dostepy_dodatkowe: lista });
                    if (!ok) showToast('Nie udało się zapisać dostępu dodatkowego.', 'error');
                    return ok;
                  }}
                />
              </div>

              {/* Portfel */}
              <div className="space-y-4 border-t border-slate-200 pt-4 mt-4">
                <h3 className="font-black text-xs text-slate-500 uppercase tracking-wider whitespace-nowrap">Portfel</h3>
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex justify-between items-center">
                  {(() => {
                    const walletVal = parseFloat(String(profileClient.wallet).replace(/[^0-9.-]+/g, "")) || 0;
                    let walletClass = 'bg-slate-100 text-slate-800 border-slate-200';
                    if (walletVal < 0) walletClass = 'bg-rose-100 text-rose-800 border-rose-200';
                    else if (walletVal > 0) walletClass = 'bg-emerald-100 text-emerald-800 border-emerald-200';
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
                  <div className="flex gap-3">
                    <button onClick={() => setIsWalletHistoryOpen(true)} className="text-slate-600 text-xs font-bold underline cursor-pointer whitespace-nowrap">🕒 POKAŻ HISTORIĘ PORTFELA I OPERACJI</button>
                    <button onClick={() => setIsTopUpWalletOpen(true)} className="bg-amber-600 text-white px-4 py-2 rounded-xl text-xs font-black cursor-pointer whitespace-nowrap">+ UZUPEŁNIJ PORTFEL</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: EDYTUJ KARNET */}
      {editingPassModal && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">✏️ Edytuj karnet</h3>
              <button onClick={() => setEditingPassModal(null)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-bold">Wybierz nowy karnet z bazy</label>
                <select
                  value={editingPassModal.nazwa || ''}
                  onChange={(e) => {
                    const wybranyNazwa = e.target.value;
                    const def = dostepneKarnety.find(k => k.nazwa === wybranyNazwa);
                    const isContract = isContractPass(def) || isContractPass({ nazwa: wybranyNazwa });
                    setEditingPassModal({
                      ...editingPassModal,
                      nazwa: wybranyNazwa,
                      isContract12M: isContract,
                      cena: def ? `${def.cena} PLN` : editingPassModal.cena
                    });
                  }}
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold cursor-pointer"
                >
                  <option value="">-- Wybierz karnet z bazy --</option>
                  {dostepneKarnety.map(k => (
                    <option key={k.id} value={k.nazwa}>{k.nazwa} ({k.cena} PLN){isContractPass(k) ? ' • Umowa 12M' : ''}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-bold">Ważny do</label>
                <input
                  type="date"
                  value={editingPassModal.waznyDo || ''}
                  onChange={(e) => setEditingPassModal({...editingPassModal, waznyDo: e.target.value})}
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold cursor-pointer"
                />
              </div>
              <div className="space-y-1">
                <label className="font-bold">Pozostało wejść</label>
                <input
                  type="number"
                  value={editingPassModal.pozostaloWejsc ?? ''}
                  onChange={(e) => setEditingPassModal({...editingPassModal, pozostaloWejsc: e.target.value === '' ? null : parseInt(e.target.value, 10)})}
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold"
                />
              </div>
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

      {/* MODAL: STATUS KARNETU (ZAWIESZENIE / BLOKADA) */}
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
                    Zatrzymuje bieg karnetu. Liczba dni zawieszenia zostanie wyliczona <strong>dopiero w momencie odwieszenia</strong> i wtedy doliczona do ważności.
                  </p>
                </div>
                {suspendPassTarget.zawieszonyOd && isPassCurrentlySuspended(suspendPassTarget, todayStr) ? (
                  <div className="space-y-3 text-xs mt-4">
                    <div className="flex bg-white rounded-lg border border-amber-200 overflow-hidden font-bold">
                      <div className="flex-1 py-1.5 text-center bg-amber-200 text-amber-900">Karnet zawieszony</div>
                    </div>
                    <div className="space-y-1">
                      <label className="font-bold text-amber-900">Zawieszony od dnia</label>
                      <div className="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 font-bold font-mono">{suspendPassTarget.zawieszonyOd}</div>
                    </div>
                    {suspendPassTarget.zawieszonyDo && (
                      <div className="space-y-1">
                        <label className="font-bold text-amber-900">Planowane zakończenie</label>
                        <div className="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 font-bold font-mono">{suspendPassTarget.zawieszonyDo}</div>
                      </div>
                    )}
                    <div className="space-y-1">
                      <label className="font-bold text-amber-900">Liczba dni zawieszenia (dotychczas)</label>
                      <div className="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 font-bold font-mono">{Math.max(0, Math.floor((new Date(todayStr).getTime() - new Date(suspendPassTarget.zawieszonyOd).getTime()) / (1000 * 60 * 60 * 24)))} dni</div>
                    </div>
                    <button type="button" onClick={() => { handleOdwiesKarnet(suspendPassTarget); setIsSuspendModalOpen(false); }} className="w-full bg-amber-600 hover:bg-amber-700 text-white font-black py-2.5 rounded-xl transition-colors shadow-sm cursor-pointer">Odwieś karnet teraz i dolicz dni</button>
                  </div>
                ) : (
                  <form onSubmit={handleConfirmSuspendPass} className="space-y-3 text-xs mt-4">
                    <div className="flex bg-white rounded-lg border border-amber-200 overflow-hidden font-bold">
                      <button type="button" onClick={() => setSuspendMode('days')} className={`flex-1 py-1.5 cursor-pointer transition-colors ${suspendMode === 'days' ? 'bg-amber-200 text-amber-900' : 'text-amber-700 hover:bg-amber-50'}`}>Liczba dni</button>
                      <button type="button" onClick={() => setSuspendMode('dates')} className={`flex-1 py-1.5 border-l border-amber-200 cursor-pointer transition-colors ${suspendMode === 'dates' ? 'bg-amber-200 text-amber-900' : 'text-amber-700 hover:bg-amber-50'}`}>Od-Do</button>
                    </div>

                    {suspendMode === 'days' ? (
                      <div className="space-y-1">
                        <label className="font-bold text-amber-900">Liczba dni zawieszenia od dzisiaj</label>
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
                    <p className="text-[9px] text-amber-700 leading-tight">Data zakończenia jest orientacyjna — realną liczbę dni system doliczy dopiero przy ręcznym odwieszeniu.</p>
                    <button type="submit" className="w-full bg-amber-600 hover:bg-amber-700 text-white font-black py-2.5 rounded-xl transition-colors shadow-sm cursor-pointer">Zatwierdź zawieszenie</button>
                  </form>
                )}
              </div>
              <div className="space-y-4 border border-rose-200 bg-rose-50/50 p-5 rounded-2xl flex flex-col justify-between">
                <div>
                  <h4 className="font-black text-rose-900 text-xs uppercase flex items-center gap-2"><span>🔒</span> Zablokuj karnet</h4>
                  <p className="text-[10px] text-rose-800 leading-tight mt-1">
                    Blokuje wejście do klubu oraz zapisy. Wypisuje z nadchodzących zajęć. <strong>NIE przedłuża</strong> ważności karnetu.
                  </p>
                </div>
                <form onSubmit={handleConfirmBlockPass} className="space-y-3 text-xs mt-4">
                  <div className="flex bg-white rounded-lg border border-rose-200 overflow-hidden font-bold">
                    <button type="button" onClick={() => setBlockMode('days')} className={`flex-1 py-1.5 cursor-pointer transition-colors ${blockMode === 'days' ? 'bg-rose-200 text-rose-900' : 'text-rose-600 hover:bg-rose-50'}`}>Liczba dni</button>
                    <button type="button" onClick={() => setBlockMode('dates')} className={`flex-1 py-1.5 border-l border-rose-200 cursor-pointer transition-colors ${blockMode === 'dates' ? 'bg-rose-200 text-rose-900' : 'text-rose-600 hover:bg-rose-50'}`}>Od-Do</button>
                  </div>
                  {blockMode === 'days' ? (
                    <div className="space-y-1">
                      <label className="font-bold text-rose-900">Liczba dni blokady od dzisiaj</label>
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

      {/* MODAL: HISTORIA ZAWIESZEŃ */}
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
                  <div className="font-bold text-sky-900 mb-2">Karnet: {karnet.nazwa}</div>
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

      {/* MODAL: POTWIERDZENIE WYPISANIA (ADMIN I TRENER) */}
      {clientToUnregister && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">⚠ Wypisz uczestnika</h3>
              <button onClick={() => setClientToUnregister(null)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <div className="space-y-3 text-xs text-slate-700">
              <p>Czy na pewno chcesz wypisać użytkownika <strong>{clientToUnregister.firstName} {clientToUnregister.lastName}</strong> z zajęć?</p>
              
              {appRole === 'trener' && (
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-rose-800 font-medium">
                  ℹ️ Tryb trenera: Wejście z karnetu ilościowego <strong>zostanie odjęte</strong> (brak zwrotu wejścia).
                </div>
              )}

              <div className="bg-sky-50 p-3 rounded-xl border border-sky-200 space-y-2">
                <label className="flex items-center gap-2 cursor-pointer font-bold text-sky-950">
                  <input
                    type="checkbox"
                    checked={blokadaZapisow}
                    onChange={(e) => setBlokadaZapisow(e.target.checked)}
                    className="w-4 h-4 accent-amber-600 rounded cursor-pointer"
                  />
                  <span>Nałóż blokadę zapisów</span>
                </label>
                {blokadaZapisow && (
                  <div className="pl-6 pt-1 space-y-1">
                    <label className="text-slate-600 block">Długość blokady (w dniach):</label>
                    <input
                      type="number"
                      min="1"
                      value={dlugoscBlokady}
                      onChange={(e) => setDlugoscBlokady(e.target.value)}
                      className="w-20 bg-white border border-sky-300 rounded-lg px-2 py-1 font-bold text-slate-800"
                    />
                  </div>
                )}
              </div>
            </div>
            <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
              <button onClick={() => setClientToUnregister(null)} className="bg-slate-100 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer">Anuluj</button>
              <button onClick={handlePotwierdzWypisanie} className="bg-rose-600 hover:bg-rose-700 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer">Potwierdź wypisanie</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: OZNACZ JAKO NIEOBECNEGO (TYLKO ADMINISTRATOR) */}
      {clientToMarkAbsent && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-amber-200">
            <div className="flex items-center justify-between border-b border-amber-100 pb-3">
              <h3 className="font-black text-sm text-amber-950 uppercase tracking-wider">🚫 Oznacz jako nieobecnego</h3>
              <button onClick={() => setClientToMarkAbsent(null)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <div className="space-y-3 text-xs text-slate-700">
              <p>Użytkownik <strong>{clientToMarkAbsent.firstName} {clientToMarkAbsent.lastName}</strong> zostanie oznaczony jako nieobecny na zajęciach. To wydarzenie zostanie zapisane w logach.</p>
              <div className="bg-amber-50 p-3 rounded-xl border border-amber-200 space-y-2">
                <label className="flex items-center gap-2 cursor-pointer font-bold text-amber-950">
                  <input
                    type="checkbox"
                    checked={blokadaZapisow}
                    onChange={(e) => setBlokadaZapisow(e.target.checked)}
                    className="w-4 h-4 accent-amber-600 rounded cursor-pointer"
                  />
                  <span>Nałóż blokadę zapisów za niestawienie się</span>
                </label>
                {blokadaZapisow && (
                  <div className="pl-6 pt-1 space-y-1">
                    <label className="text-slate-600 block">Długość blokady (w dniach):</label>
                    <input
                      type="number"
                      min="1"
                      value={dlugoscBlokady}
                      onChange={(e) => setDlugoscBlokady(e.target.value)}
                      className="w-20 bg-white border border-amber-300 rounded-lg px-2 py-1 font-bold text-slate-800"
                    />
                  </div>
                )}
              </div>
            </div>
            <div className="pt-4 flex justify-end gap-2 border-t border-amber-100">
              <button onClick={() => setClientToMarkAbsent(null)} className="bg-slate-100 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer">Anuluj</button>
              <button onClick={handlePotwierdzNieobecnosc} className="bg-amber-600 hover:bg-amber-700 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer">Potwierdź nieobecność</button>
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
          cenaCennik={parseFloat(String(dostepneKarnety.find(k => k.nazwa === rataDoOplaty.karnet?.nazwa)?.cena ?? '')) || null}
          onClose={() => setRataDoOplaty(null)}
          onOplacono={(wynik) => {
            const id = rataDoOplaty.klientId;
            setRataDoOplaty(null);
            const popraw = <T extends { id?: unknown; powodBlokady?: unknown } | null>(c: T) => {
              if (!c || c.id !== id) return c;
              const blokadaZaUmowe = /(umow|wpłat|wplat)/i.test(String(c.powodBlokady || ''));
              return {
                ...c,
                karnetyKlubowicza: wynik.karnety,
                umowa_oplacona_do: wynik.waznyDo,
                price: `${(wynik.cena || 0).toFixed(2)} PLN`,
                expiresDate: wynik.wygasa,
                ...(blokadaZaUmowe ? { blokadaDo: null, powodBlokady: null } : {}),
              };
            };
            setKlienciList(prev => prev.map(popraw));
            setProfileClient((prev: { id?: unknown; powodBlokady?: unknown } | null) => popraw(prev));
            showToast(`Opłacono ratę ${wynik.rata} (${(wynik.cena || 0).toFixed(2)} PLN). Umowa ważna do ${wynik.waznyDo}.`);
            loadData();
          }}
        />
      )}

      {/* MODAL: PRZEDŁUŻ KARNET */}
      {isExtendPassModalOpen && profileClient && extendPassTarget && (() => {
        const effectiveDiscount = getEffectiveDiscount(profileClient);
        const defKarnetu = dostepneKarnety.find(k => k.nazwa === (extendSelectedNewPassName || extendPassTarget.nazwa));
        const isContract = isContractPass(extendPassTarget) || isContractPass(defKarnetu);
        const basePrice = defKarnetu ? parseFloat(defKarnetu.cena) : parseFloat(extendPassTarget.cena.replace(/[^0-9.]/g, '')) || 0;
        const finalPrice = (effectiveDiscount.percent > 0 && !isContract && basePrice > 150) ? basePrice * (1 - effectiveDiscount.percent / 100) : basePrice;

        return (
          <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
            <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
              <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">🕒 Przedłuż karnet</h3>
                <button onClick={() => setIsExtendPassModalOpen(false)} className="text-slate-400 font-bold cursor-pointer">✕</button>
              </div>
              <form onSubmit={handleConfirmExtendPass} className="space-y-4 text-xs">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Karnet</label>
                  <div className="flex gap-2 items-center">
                    {isEditingNewPassType ? (
                      <select
                        value={extendSelectedNewPassName}
                        onChange={(e) => setExtendSelectedNewPassName(e.target.value)}
                        className="w-full bg-white border border-sky-200 rounded-xl px-3 py-2 font-bold cursor-pointer"
                      >
                        {dostepneKarnety.map(k => (
                          <option key={k.id} value={k.nazwa}>{k.nazwa} ({k.cena} PLN){isContractPass(k) ? ' • Umowa 12M' : ''}</option>
                        ))}
                      </select>
                    ) : (
                      <div className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold">
                        {extendSelectedNewPassName || extendPassTarget.nazwa}
                      </div>
                    )}
                    <button type="button" onClick={() => setIsEditingNewPassType(!isEditingNewPassType)} className="p-2 border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer">✏️</button>
                  </div>
                </div>

                <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-3 space-y-1.5 text-[11px]">
                  <div className="flex justify-between text-slate-600">
                    <span>Cena katalogowa:</span>
                    <span className="font-bold">{basePrice.toFixed(2)} PLN</span>
                  </div>
                  {effectiveDiscount.percent > 0 && !isContract && basePrice > 150 && (
                    <div className="flex justify-between text-emerald-700 font-bold">
                      <span>Rabat {effectiveDiscount.label}:</span>
                      <span>-{effectiveDiscount.percent}% (-{(basePrice - finalPrice).toFixed(2)} PLN)</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-900 font-black text-xs pt-1 border-t border-amber-200">
                    <span>Cena po przedłużeniu:</span>
                    <span className="text-emerald-700">{finalPrice.toFixed(2)} PLN</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Nowa data wygaśnięcia</label>
                  <div className="flex gap-2 items-center">
                    {isEditingNewDate ? (
                      <input
                        type="date"
                        value={extendNewDate}
                        onChange={(e) => setExtendNewDate(e.target.value)}
                        className="w-full bg-white border border-sky-200 rounded-xl px-3 py-2 font-bold cursor-pointer"
                      />
                    ) : (
                      <div className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold font-mono">{extendNewDate}</div>
                    )}
                    <button type="button" onClick={() => setIsEditingNewDate(!isEditingNewDate)} className="p-2 border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer">✏️</button>
                  </div>
                </div>
                <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                  <button type="button" onClick={() => setIsExtendPassModalOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer">Anuluj</button>
                  <button type="submit" className="bg-sky-900 hover:bg-sky-800 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer">Przedłuż karnet</button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL: HISTORIA PORTFELA */}
      {isWalletHistoryOpen && profileClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">🕒 Logi użytkownika: {profileClient.firstName} {profileClient.lastName}</h3>
              <button onClick={() => setIsWalletHistoryOpen(false)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <div className="overflow-x-auto text-xs max-h-72 overflow-y-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider border-b border-slate-200">
                    <th className="py-2.5 px-3 whitespace-nowrap">Data</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Typ operacji</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Kwota</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Opis</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {profileClient.transakcje && profileClient.transakcje.map((t: any) => (
                    <tr key={t.id}>
                      <td className="py-2.5 px-3 font-mono whitespace-nowrap">{new Date(t.created_at).toLocaleString('pl-PL')}</td>
                      <td className="py-2.5 px-3 font-bold text-sky-900 whitespace-nowrap">{t.typ_operacji}</td>
                      <td className={`py-2.5 px-3 font-black whitespace-nowrap ${t.kwota < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                        {t.kwota ? `${t.kwota > 0 ? '+' : ''}${t.kwota} PLN` : '-'}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-600">{t.opis}</td>
                    </tr>
                  ))}
                  {(!profileClient.transakcje || profileClient.transakcje.length === 0) && (
                    <tr key="empty-trans">
                      <td colSpan={4} className="py-8 text-center text-slate-400">Brak zarejestrowanych transakcji w bazie.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="pt-3 flex justify-end border-t border-sky-100">
              <button onClick={() => setIsWalletHistoryOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2 rounded-xl text-xs cursor-pointer">Zamknij</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DOŁADUJ PORTFEL */}
      {isTopUpWalletOpen && profileClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">💰 Zmień stan portfela</h3>
              <button onClick={() => setIsTopUpWalletOpen(false)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <form onSubmit={handleTopUpWalletSubmit} className="space-y-4 text-xs">
              <WyborRodzajuPortfela wartosc={walletRodzaj} onZmiana={setWalletRodzaj} />
              <div className="space-y-1">
                <label className="font-bold text-slate-700">Kwota zmiany (np. 50 lub -30 dla obciążenia) *</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="0.00"
                  value={walletAmountInput}
                  onChange={(e) => setWalletAmountInput(e.target.value)}
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold"
                />
              </div>
              <div className="space-y-1">
                <label className="font-bold text-slate-700">Tytuł operacji</label>
                <input
                  type="text"
                  placeholder="np. Wpłata gotówkowa w klubie"
                  value={walletReasonInput}
                  onChange={(e) => setWalletReasonInput(e.target.value)}
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold"
                />
              </div>
              <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                <button type="button" onClick={() => setIsTopUpWalletOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer">Anuluj</button>
                <button type="submit" className="bg-amber-600 hover:bg-amber-700 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer">Zatwierdź zmianę</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DODAJ WYDARZENIE DO ZEGARA ODLICZAJĄCEGO */}
      {isCountdownModalOpen && (
        <div className="fixed inset-0 bg-slate-950/60 z-[70] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-lg">⏳</span>
                <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">
                  {appRole === 'admin' ? 'Dodaj globalne odliczanie' : 'Dodaj odliczanie do wydarzenia'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCountdownModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveCountdownEvent} className="space-y-4 text-xs">
              <div className="bg-sky-50 border border-sky-200/80 rounded-2xl p-3 text-sky-950 font-medium leading-relaxed">
                {appRole === 'admin'
                  ? 'Wydarzenie dodane przez Ciebie będzie widoczne na górze strony głównej u wszystkich klubowiczów i trenerów aż do dnia wydarzenia włącznie.'
                  : 'Dodaj własne wydarzenie (np. zawody, HYROX, wyjazd). Będzie widoczne wyłącznie na Twoim koncie do dnia wydarzenia włącznie.'}
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Nazwa wydarzenia *</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  placeholder={appRole === 'admin' ? 'np. HYROX POZNAŃ / ZAWODY KLUBOWE' : 'np. Mój start w HYROX / Obóz'}
                  value={countdownTitleInput}
                  onChange={(e) => setCountdownTitleInput(e.target.value)}
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Data wydarzenia *</label>
                <input
                  type="date"
                  required
                  min={todayStr}
                  value={countdownDateInput}
                  onChange={(e) => setCountdownDateInput(e.target.value)}
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800 focus:outline-none focus:border-sky-500 cursor-pointer"
                />
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-sky-100">
                <button
                  type="button"
                  onClick={() => setIsCountdownModalOpen(false)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  disabled={isSavingCountdown}
                  className={`bg-sky-950 hover:bg-sky-900 text-white font-black px-6 py-2.5 rounded-xl uppercase tracking-wider shadow-sm transition-colors cursor-pointer ${
                    isSavingCountdown ? 'opacity-50 cursor-not-allowed' : ''
                  }`}
                >
                  {isSavingCountdown ? 'Zapisywanie...' : 'Dodaj do zegara'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL Z GRAFIKU: WYDARZENIE JEDNODNIOWE LUB KILKUDNIOWE */}
      {isMultiDayModalOpen && (
        <div className="fixed inset-0 bg-slate-950/60 z-[70] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">
                ⛺ Dodaj wydarzenie specjalne
              </h3>
              <button onClick={() => setIsMultiDayModalOpen(false)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            
            <form onSubmit={handleSaveMultiDayEvent} className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Typ wydarzenia:</label>
                <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setEventModeType('jednodniowe')}
                    className={`py-2 text-center rounded-lg font-black uppercase text-[11px] transition-all cursor-pointer ${
                      eventModeType === 'jednodniowe'
                        ? 'bg-white text-sky-950 shadow-sm'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    1 Dzień (Jednodniowe)
                  </button>
                  <button
                    type="button"
                    onClick={() => setEventModeType('kilkudniowe')}
                    className={`py-2 text-center rounded-lg font-black uppercase text-[11px] transition-all cursor-pointer ${
                      eventModeType === 'kilkudniowe'
                        ? 'bg-white text-sky-950 shadow-sm'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Kilkudniowe (Obóz)
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Nazwa wydarzenia *</label>
                <input 
                  type="text"
                  required
                  placeholder={eventModeType === 'jednodniowe' ? 'np. DZIEN OTWARTY / SWIETO KLUBU' : 'np. OBÓZ W WAŁCZU'}
                  value={multiDayTitle}
                  onChange={(e) => setMultiDayTitle(e.target.value)}
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800"
                />
              </div>

              {eventModeType === 'jednodniowe' ? (
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Data wydarzenia *</label>
                  <input 
                    type="date"
                    required
                    value={multiDayFrom}
                    onChange={(e) => {
                      setMultiDayFrom(e.target.value);
                      setMultiDayTo(e.target.value);
                    }}
                    className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Data od *</label>
                    <input 
                      type="date"
                      required
                      value={multiDayFrom}
                      onChange={(e) => setMultiDayFrom(e.target.value)}
                      className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Data do *</label>
                    <input 
                      type="date"
                      required
                      value={multiDayTo}
                      onChange={(e) => setMultiDayTo(e.target.value)}
                      className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800"
                    />
                  </div>
                </div>
              )}

              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-amber-900 text-[11px] leading-relaxed">
                ⚠️ W wybranym terminie wszystkie zajęcia z grafiku zostaną automatycznie oznaczone jako odwołane z powodu tego wydarzenia, a uczestnikom zostaną natychmiast zwrócone wejścia na karnety.
              </div>

              <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                <button type="button" onClick={() => setIsMultiDayModalOpen(false)} className="bg-slate-100 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer">Anuluj</button>
                <button type="submit" className="bg-amber-600 hover:bg-amber-700 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer">
                  {eventModeType === 'jednodniowe' ? 'Zapisz wydarzenie 1-dniowe' : 'Zapisz wydarzenie kilkudniowe'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL Z GRAFIKU: HISTORIA ZAJĘĆ */}
      {historyModalClass && (
        <div className="fixed inset-0 bg-slate-950/60 z-[70] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">🕒 Historia zajęć: {historyModalClass.title} ({historyModalClass.displayDate})</h3>
              <button onClick={() => setHistoryModalClass(null)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>

            <div className="overflow-x-auto text-xs max-h-72 overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-sky-50 text-sky-900 uppercase text-[10px] tracking-wider border-b border-sky-200">
                    <th className="py-2.5 px-3">Data</th>
                    <th className="py-2.5 px-3">Typ operacji</th>
                    <th className="py-2.5 px-3">Szczegóły logu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {modalHistoryData.map((hItem: any) => {
                    const matchedClient = hItem.klient_id ? klienciList.find(c => Number(c.id) === Number(hItem.klient_id)) : null;
                    const resolvedPersonName = matchedClient
                      ? `${matchedClient.firstName || ''} ${matchedClient.lastName || ''}`.trim()
                      : (hItem.klient_id ? `Klubowicz #${hItem.klient_id}` : '');
                    const rawOpis = String(hItem.opis || '');
                    const enhancedOpis = (resolvedPersonName && rawOpis.startsWith('Klubowicz - '))
                      ? rawOpis.replace(/^Klubowicz - /, `${resolvedPersonName} - `)
                      : rawOpis;

                    return (
                      <tr key={hItem.id}>
                        <td className="py-3 px-3 font-mono whitespace-nowrap">
                          {new Date(hItem.created_at).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </td>
                        <td className="py-3 px-3 font-bold uppercase text-[10px] tracking-wider text-sky-800 whitespace-nowrap">
                          {hItem.typ_operacji.replace(/_/g, ' ')}
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-700">
                          {resolvedPersonName && !enhancedOpis.toLowerCase().includes(resolvedPersonName.toLowerCase()) && (
                            <span className="font-black text-sky-950 mr-1.5">[{resolvedPersonName}]</span>
                          )}
                          {enhancedOpis}
                        </td>
                      </tr>
                    );
                  })}
                  {modalHistoryData.length === 0 && (
                    <tr key="empty-history">
                      <td colSpan={3} className="py-8 text-center text-slate-400">Brak zarejestrowanych zdarzeń w historii tych zajęć.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="pt-3 flex justify-end border-t border-sky-100">
              <button onClick={() => setHistoryModalClass(null)} className="bg-slate-100 text-slate-700 font-bold px-4 py-2 rounded-xl text-xs cursor-pointer">Zamknij</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL Z GRAFIKU: EDYCJA ZAJĘĆ */}
      {editClassModalData && (
        <div className="fixed inset-0 bg-slate-950/60 z-[70] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">✏️ Edytuj zajęcia ({editClassModalData.displayDate})</h3>
              <button onClick={() => setEditClassModalData(null)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleSaveClassEdit} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Godzina rozpoczęcia</label>
                  <div className="flex gap-2">
                    <input type="text" maxLength={2} value={editStartHour} onChange={(e) => setEditStartHour(e.target.value)} className="w-14 bg-sky-50/50 border border-sky-200 rounded-xl px-2 py-2 text-center font-bold" />
                    <span className="self-center font-bold">:</span>
                    <input type="text" maxLength={2} value={editStartMin} onChange={(e) => setEditStartMin(e.target.value)} className="w-14 bg-sky-50/50 border border-sky-200 rounded-xl px-2 py-2 text-center font-bold" />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Godzina zakończenia</label>
                  <div className="flex gap-2">
                    <input type="text" maxLength={2} value={editEndHour} onChange={(e) => setEditEndHour(e.target.value)} className="w-14 bg-sky-50/50 border border-sky-200 rounded-xl px-2 py-2 text-center font-bold" />
                    <span className="self-center font-bold">:</span>
                    <input type="text" maxLength={2} value={editEndMin} onChange={(e) => setEditEndMin(e.target.value)} className="w-14 bg-sky-50/50 border border-sky-200 rounded-xl px-2 py-2 text-center font-bold" />
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Trener</label>
                <select 
                  value={editTrainer} 
                  onChange={(e) => setEditTrainer(e.target.value)} 
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800"
                >
                  <option value="">-- Wybierz trenera --</option>
                  {zespolTrenerzy.map((t: any) => (
                    <option key={t.id} value={t.imie_nazwisko || t.nazwa}>{t.imie_nazwisko || t.nazwa}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Limit miejsc</label>
                <input type="number" min="1" value={editLimit} onChange={(e) => setEditLimit(e.target.value)} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" />
              </div>

              <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                <button type="button" onClick={() => setEditClassModalData(null)} className="bg-slate-100 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer">Anuluj</button>
                <button type="submit" className="bg-amber-600 hover:bg-amber-700 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer">Zapisz zmiany</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL Z GRAFIKU: DUPLIKUJ ZAJĘCIA */}
      {duplicateModalData && (
        <div className="fixed inset-0 bg-slate-950/60 z-[70] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">📋 Duplikuj zajęcia</h3>
              <button onClick={() => setDuplicateModalData(null)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleSaveDuplicateClass} className="space-y-4 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700">Wybierz datę docelową</label>
                <input type="date" value={dupDate} onChange={(e) => setDupDate(e.target.value)} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Godzina startu</label>
                  <div className="flex gap-2">
                    <input type="text" maxLength={2} value={dupStartHour} onChange={(e) => setDupStartHour(e.target.value)} className="w-14 bg-sky-50/50 border border-sky-200 rounded-xl px-2 py-2 text-center font-bold" />
                    <span className="self-center font-bold">:</span>
                    <input type="text" maxLength={2} value={dupStartMin} onChange={(e) => setDupStartMin(e.target.value)} className="w-14 bg-sky-50/50 border border-sky-200 rounded-xl px-2 py-2 text-center font-bold" />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Godzina końca</label>
                  <div className="flex gap-2">
                    <input type="text" maxLength={2} value={dupEndHour} onChange={(e) => setDupEndHour(e.target.value)} className="w-14 bg-sky-50/50 border border-sky-200 rounded-xl px-2 py-2 text-center font-bold" />
                    <span className="self-center font-bold">:</span>
                    <input type="text" maxLength={2} value={dupEndMin} onChange={(e) => setDupEndMin(e.target.value)} className="w-14 bg-sky-50/50 border border-sky-200 rounded-xl px-2 py-2 text-center font-bold" />
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Rodzaj zajęć</label>
                <select value={dupPlan} onChange={(e) => setDupPlan(e.target.value)} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800">
                  <option value="">-- Wybierz plan --</option>
                  {rodzajeZajec.map((r: any) => (
                    <option key={r.id} value={r.nazwa}>{r.nazwa}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Trener</label>
                <select 
                  value={dupTrainer} 
                  onChange={(e) => setDupTrainer(e.target.value)} 
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800"
                >
                  <option value="">-- Wybierz trenera --</option>
                  {zespolTrenerzy.map((t: any) => (
                    <option key={t.id} value={t.imie_nazwisko || t.nazwa}>{t.imie_nazwisko || t.nazwa}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Limit miejsc</label>
                <input type="number" min="1" value={dupLimit} onChange={(e) => setDupLimit(e.target.value)} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" />
              </div>

              <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                <button type="button" onClick={() => setDuplicateModalData(null)} className="bg-slate-100 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer">Anuluj</button>
                <button type="submit" className="bg-amber-600 hover:bg-amber-700 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer">Zduplikuj zajęcia</button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}