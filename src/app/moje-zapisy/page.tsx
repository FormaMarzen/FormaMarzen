"use client";

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';
import { pobierzListeKlientow } from '@/lib/klienciLista';
import { dostepObejmujeZajecia } from '@/lib/dostepyDodatkowe';
import { authFetch } from '@/lib/authFetch';
import { wypiszZZajecPrzezBaze } from '@/lib/wypisZZajec';

// Bezpośrednia, bezpieczna inicjalizacja klienta Supabase
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Pomocnik do nielimitowanego pobierania rekordów z obsługą stronicowania Supabase
const fetchAllFromSupabase = async (
  table: string,
  orderBy: string = 'id',
  ascending: boolean = false,
  maxPages: number = 50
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

// Klucz zapisu: „{id}_{DD/MM}” (grafik) albo „j_{id}_{DD/MM}” (zajęcia jednorazowe).
// Data jest zawsze po ostatnim „_”, numer zajęć – przed nią (bez przedrostka „j_”).
function rozbijKluczZajec(classKey?: string | null): { classId: string; jednorazowe: boolean; datePart: string } {
  const k = classKey ? String(classKey) : '';
  const jednorazowe = k.startsWith('j_');
  const reszta = jednorazowe ? k.slice(2) : k;
  const i = reszta.lastIndexOf('_');
  if (i < 0) return { classId: reszta, jednorazowe, datePart: '' };
  return { classId: reszta.slice(0, i), jednorazowe, datePart: reszta.slice(i + 1) };
}

// Data „DD/MM” bez roku: rok z dnia zapisu; gdy wyszłaby wyraźnie przed dniem zapisu
// (np. zapis 28.12 na 02/01), to zajęcia są w następnym roku.
function dataBezRoku(d: number, m: number, rok: number, createdAt?: string): Date {
  const data = new Date(rok, m - 1, d);
  if (createdAt) {
    const zapis = new Date(createdAt);
    if (!isNaN(zapis.getTime()) && data.getTime() < zapis.getTime() - 60 * 24 * 60 * 60 * 1000) {
      return new Date(rok + 1, m - 1, d);
    }
  }
  return data;
}

export default function MojeZapisyPage() {
  const [activeTab, setActiveTab] = useState<'zapisy' | 'ranking'>('zapisy');
  const [isOnlyRanking, setIsOnlyRanking] = useState(false);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isUnregistering, setIsUnregistering] = useState(false);
  
  // Zapisy i interakcje
  const [zapisyNadchodzace, setZapisyNadchodzace] = useState<any[]>([]);
  const [showAllActive, setShowAllActive] = useState(false);
  const [zapisyPrzeszle, setZapisyPrzeszle] = useState<any[]>([]);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [zapisyNieobecne, setZapisyNieobecne] = useState<any[]>([]);
  const [itemToUnregister, setItemToUnregister] = useState<any | null>(null);

  // Ranking globalny, wyszukiwarki i zwijanie powyżej 10 osób
  const [allUsersAttendance, setAllUsersAttendance] = useState<any[]>([]);
  const [allUsersAbsence, setAllUsersAbsence] = useState<any[]>([]);
  
  const [rankingFilterMonth, setRankingFilterMonth] = useState(new Date().getMonth());
  const [rankingFilterQuarter, setRankingFilterQuarter] = useState<number>(Math.floor(new Date().getMonth() / 3) + 1);
  const [rankingFilterYear, setRankingFilterYear] = useState(new Date().getFullYear());
  
  const [rankingSearchMonth, setRankingSearchMonth] = useState('');
  const [rankingSearchQuarter, setRankingSearchQuarter] = useState('');
  const [rankingSearchYear, setRankingSearchYear] = useState('');
  const [rankingSearchAllTime, setRankingSearchAllTime] = useState('');
  const [rankingSearchAbsence, setRankingSearchAbsence] = useState('');

  const [showAllRankingMonth, setShowAllRankingMonth] = useState(false);
  const [showAllRankingQuarter, setShowAllRankingQuarter] = useState(false);
  const [showAllRankingYear, setShowAllRankingYear] = useState(false);
  const [showAllRankingAllTime, setShowAllRankingAllTime] = useState(false);
  const [showAllRankingAbsence, setShowAllRankingAbsence] = useState(false);

  // Statystyki użytkownika
  const [statsMonth, setStatsMonth] = useState(new Date().getMonth());
  const [statsYear, setStatsYear] = useState(new Date().getFullYear());

  // Stan nadrzędnych reguł rezerwacji
  const [bookingRules, setBookingRules] = useState<any>({
    cancel_deadline_minutes: 90,
    cancel_deadline_per_class: {},
    booking_cutoff_minutes: null,
    booking_cutoff_per_class: {},
    booking_window_days: 14,
    booking_window_per_pass: {},
    expired_pass_grace_days: 15,
    expired_pass_grace_per_pass: {},
    max_daily_bookings: null,
    max_daily_same_type_bookings: 1
  });

  // Bezpieczne parsowanie daty z uwzględnieniem roku utworzenia wpisu
  const parseDateFromClassKey = useCallback((classKey: string, createdAt?: string) => {
    const datePart = rozbijKluczZajec(classKey).datePart;
    
    let fallbackYear = new Date().getFullYear();
    if (createdAt) {
      const cd = new Date(createdAt);
      if (!isNaN(cd.getFullYear())) {
        fallbackYear = cd.getFullYear();
      }
    }

    if (!datePart) return createdAt ? new Date(createdAt) : new Date();

    if (datePart.includes('/')) {
      const segments = datePart.split('/');
      if (segments.length === 2) {
        const [d, m] = segments;
        return dataBezRoku(parseInt(d, 10), parseInt(m, 10), fallbackYear, createdAt);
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
          const fullYear = y.length === 2 ? 2000 + parseInt(y, 10) : parseInt(y, 10);
          return new Date(fullYear, parseInt(m, 10) - 1, parseInt(d, 10));
        }
      } else if (segments.length === 2) {
        const [d, m] = segments;
        return dataBezRoku(parseInt(d, 10), parseInt(m, 10), fallbackYear, createdAt);
      }
    }
    return createdAt ? new Date(createdAt) : new Date();
  }, []);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [
        sessionRes,
        rulesRes,
        szablonyData,
        jednorazoweData,
        nadpisaniaData,
        allRecords,
        allClients
      ] = await Promise.all([
        supabase.auth.getSession(),
        supabase.from('club_booking_rules').select('*').order('created_at', { ascending: false }).limit(1).maybeSingle(),
        fetchAllFromSupabase('grafik_zajec', 'id', true, 20),
        fetchAllFromSupabase('zajecia_jednorazowe', 'id', true, 20),
        fetchAllFromSupabase('nadpisania_zajec', 'id', false, 50),
        fetchAllFromSupabase('zapisy_zajec', 'id', false, 50),
        // PRYWATNOŚĆ: o innych osobach tylko imię, nazwisko, zdjęcie
        pobierzListeKlientow(supabase).then(lista => lista ?? fetchAllFromSupabase('klienci', 'id', true, 50))
      ]);

      if (rulesRes.data) {
        const rulesData = rulesRes.data;
        setBookingRules({
          cancel_deadline_minutes: rulesData.cancel_deadline_minutes ?? 90,
          cancel_deadline_per_class: rulesData.cancel_deadline_per_class || {},
          booking_cutoff_minutes: rulesData.booking_cutoff_minutes ?? null,
          booking_cutoff_per_class: rulesData.booking_cutoff_per_class || {},
          booking_window_days: rulesData.booking_window_days ?? 14,
          booking_window_per_pass: rulesData.booking_window_per_pass || {},
          expired_pass_grace_days: rulesData.expired_pass_grace_days ?? 15,
          expired_pass_grace_per_pass: rulesData.expired_pass_grace_per_pass || {},
          max_daily_bookings: rulesData.max_daily_bookings ?? null,
          max_daily_same_type_bookings: rulesData.max_daily_same_type_bookings ?? 1
        });
      }

      const szablonyMap = new Map<string, any>();
      szablonyData.forEach((s: any) => szablonyMap.set(String(s.id), s));

      const jednorazoweMap = new Map<string, any>();
      jednorazoweData.forEach((j: any) => jednorazoweMap.set(String(j.id), j));

      const nadpisaniaMap = new Map<string, any>();
      nadpisaniaData.forEach((n: any) => nadpisaniaMap.set(n.class_key, n));

      const clientMap = new Map<string, any>();
      allClients.forEach((c: any) => clientMap.set(String(c.id), c));

      const userEmail = sessionRes.data?.session?.user?.email;
      if (userEmail) {
        const cleanEmail = userEmail.toLowerCase().trim();
        const rawClient = allClients.find((c: any) => (c['E-mail'] || c.email || '').toLowerCase().trim() === cleanEmail);

        if (rawClient) {
          let parsedKarnety = [];
          if (Array.isArray(rawClient.karnetyKlubowicza)) {
            parsedKarnety = rawClient.karnetyKlubowicza;
          } else if (typeof rawClient.karnetyKlubowicza === 'string') {
            try { parsedKarnety = JSON.parse(rawClient.karnetyKlubowicza); } catch(e) {}
          }

          const parsedClient = {
            ...rawClient,
            firstName: rawClient['Imię'] || rawClient.Imię || rawClient.firstName || '',
            lastName: rawClient['Nazwisko'] || rawClient.Nazwisko || rawClient.lastName || '',
            karnetyKlubowicza: parsedKarnety
          };
          setCurrentUser(parsedClient);

          const userZapisyRaw = allRecords.filter((z: any) => String(z.klient_id) === String(rawClient.id));

          const uniqueUserZapisy: any[] = [];
          const seenUserClassKeys = new Set<string>();

          userZapisyRaw.forEach((z: any) => {
            const key = z.class_key ? String(z.class_key) : `id_${z.id}`;
            if (!seenUserClassKeys.has(key)) {
              seenUserClassKeys.add(key);
              uniqueUserZapisy.push(z);
            }
          });

          const nadchodzace: any[] = [];
          const przeszle: any[] = [];
          const nieobecne: any[] = [];
          const now = new Date();

          uniqueUserZapisy.forEach((z: any) => {
            const { classId, jednorazowe: czyJednorazowe } = rozbijKluczZajec(z.class_key);
            let znalezionaNazwa = z.tytul || z.zajecia || null;
            let znalezionaGodzina = '';
            let limitMiejsc = 12;

            const override = nadpisaniaMap.get(z.class_key);
            if (override) {
              if (override.start) znalezionaGodzina = override.start;
              if (override.limit) limitMiejsc = override.limit;
            }

            if (classId) {
              // klucz „j_…” to zajęcia jednorazowe – nie mylić z zajęciami z grafiku o tym samym numerze
              const szablon = czyJednorazowe ? null : szablonyMap.get(classId);
              if (szablon) {
                if (!znalezionaNazwa) znalezionaNazwa = szablon.title || szablon.nazwa;
                if (!znalezionaGodzina) znalezionaGodzina = szablon.start || szablon.start_time;
                if (szablon.limit || szablon.limit_miejsc) limitMiejsc = szablon.limit || szablon.limit_miejsc;
              } else {
                const jednorazowe = jednorazoweMap.get(classId);
                if (jednorazowe) {
                  if (!znalezionaNazwa) znalezionaNazwa = jednorazowe.title || jednorazowe.nazwa;
                  if (!znalezionaGodzina) znalezionaGodzina = jednorazowe.start_time || jednorazowe.start;
                  if (jednorazowe.limit || jednorazowe.limit_miejsc) limitMiejsc = jednorazowe.limit || jednorazowe.limit_miejsc;
                }
              }
            }

            const dataObj = parseDateFromClassKey(z.class_key, z.created_at);
            const [sh = '00', sm = '00'] = (znalezionaGodzina || '00:00').split(':');
            const fullStartDateTime = new Date(dataObj.getFullYear(), dataObj.getMonth(), dataObj.getDate(), parseInt(sh, 10), parseInt(sm, 10), 0);

            const formatDataPL = dataObj.toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' });
            const dzienTygodniaPL = dataObj.toLocaleDateString('pl-PL', { weekday: 'long' });
            const nazwaZGodzina = znalezionaGodzina ? `${znalezionaNazwa || 'Trening klubowy'} ${znalezionaGodzina}` : (znalezionaNazwa || 'Trening klubowy');

            const isPresent = z.obecny === true || z.obecny === 1 || String(z.obecny).toLowerCase() === 'true';
            const isAbsent = z.nieobecny === true || z.nieobecny === 1 || String(z.nieobecny).toLowerCase() === 'true';
            const obecnoscText = isPresent ? 'Obecny' : (isAbsent ? 'Nieobecny' : (z.status === 'krzesełko' ? 'Lista rezerwowa' : 'Zapisany'));

            const itemObj = {
              id: z.id,
              classKey: z.class_key,
              rawClassTitle: znalezionaNazwa || 'Trening',
              limit: limitMiejsc,
              data: formatDataPL,
              dzienTygodnia: dzienTygodniaPL.charAt(0).toUpperCase() + dzienTygodniaPL.slice(1),
              rawDate: dataObj,
              fullStartDateTime,
              zajecia: nazwaZGodzina,
              statusZapisu: z.status,
              karnet: parsedClient.karnetyKlubowicza?.[0]?.nazwa || 'OPEN',
              obecnosc: obecnoscText
            };

            if (isPresent || isAbsent || fullStartDateTime < now) {
              przeszle.push(itemObj);
              if (isAbsent) {
                nieobecne.push(itemObj);
              }
            } else {
              nadchodzace.push(itemObj);
            }
          });

          nadchodzace.sort((a, b) => a.fullStartDateTime.getTime() - b.fullStartDateTime.getTime());
          przeszle.sort((a, b) => b.fullStartDateTime.getTime() - a.fullStartDateTime.getTime());
          nieobecne.sort((a, b) => b.fullStartDateTime.getTime() - a.fullStartDateTime.getTime());

          setZapisyNadchodzace(nadchodzace);
          setZapisyPrzeszle(przeszle);
          setZapisyNieobecne(nieobecne);
        }
      }

      // Budowanie rankingu obecności
      const rankingMap: Record<string, any> = {};
      const seenAttendanceKeys = new Set<string>();

      allRecords.forEach((r: any) => {
        const isPresent = r.obecny === true || r.obecny === 1 || String(r.obecny).toLowerCase() === 'true';
        if (!isPresent) return;

        const kIdStr = String(r.klient_id);
        const attendanceKey = `${kIdStr}_${r.class_key || r.id}`;
        if (seenAttendanceKeys.has(attendanceKey)) return;
        seenAttendanceKeys.add(attendanceKey);

        if (!rankingMap[kIdStr]) {
          const client = clientMap.get(kIdStr);
          const imie = client ? (client['Imię'] || client.Imię || client.firstName || '') : '';
          const nazwisko = client ? (client['Nazwisko'] || client.Nazwisko || client.lastName || '') : '';
          const fullName = `${imie} ${nazwisko}`.trim();

          rankingMap[kIdStr] = {
            id: kIdStr,
            name: fullName || `Klubowicz ID: ${kIdStr}`,
            records: []
          };
        }

        const dateObj = parseDateFromClassKey(r.class_key, r.created_at);
        rankingMap[kIdStr].records.push({ date: dateObj });
      });

      setAllUsersAttendance(Object.values(rankingMap));

      // Budowanie rankingu nieobecności
      const absenceMap: Record<string, any> = {};
      const seenAbsenceKeys = new Set<string>();

      allRecords.forEach((r: any) => {
        const isAbsent = r.nieobecny === true || r.nieobecny === 1 || String(r.nieobecny).toLowerCase() === 'true';
        if (!isAbsent) return;

        const kIdStr = String(r.klient_id);
        const absenceKey = `${kIdStr}_${r.class_key || r.id}`;
        if (seenAbsenceKeys.has(absenceKey)) return;
        seenAbsenceKeys.add(absenceKey);

        if (!absenceMap[kIdStr]) {
          const client = clientMap.get(kIdStr);
          const imie = client ? (client['Imię'] || client.Imię || client.firstName || '') : '';
          const nazwisko = client ? (client['Nazwisko'] || client.Nazwisko || client.lastName || '') : '';
          const fullName = `${imie} ${nazwisko}`.trim();

          absenceMap[kIdStr] = {
            id: kIdStr,
            name: fullName || `Klubowicz ID: ${kIdStr}`,
            records: []
          };
        }

        const dateObj = parseDateFromClassKey(r.class_key, r.created_at);
        absenceMap[kIdStr].records.push({ date: dateObj });
      });

      setAllUsersAbsence(Object.values(absenceMap));

    } catch (err) {
      console.error("Ogólny błąd loadData:", err);
    } finally {
      setIsLoading(false);
    }
  }, [parseDateFromClassKey]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const path = window.location.pathname.toLowerCase();
      if (params.get('ranking') === 'true' || path.includes('admin') || path.includes('ranking')) {
        setIsOnlyRanking(true);
        setActiveTab('ranking');
      }
    }
    loadData();
  }, [loadData]);

  const handleConfirmWypisanie = async () => {
    if (!currentUser || !itemToUnregister || isUnregistering) return;

    const trainingName = itemToUnregister.rawClassTitle || '';
    const cancelDeadlineMinutes = bookingRules.cancel_deadline_per_class?.[trainingName] ?? bookingRules.cancel_deadline_minutes ?? 90;
    const now = new Date();
    const diffMinutes = (itemToUnregister.fullStartDateTime.getTime() - now.getTime()) / (1000 * 60);

    if (diffMinutes < cancelDeadlineMinutes && diffMinutes > 0) {
      if (!confirm(`Uwaga: Czas na bezpłatny wypis z tych zajęć wynosi ${cancelDeadlineMinutes} minut przed rozpoczęciem. Czy na pewno chcesz zrezygnować?`)) {
        return;
      }
    }

    setIsUnregistering(true);
    const classKey = itemToUnregister.classKey;

    try {
      const updatedKarnety = [...(currentUser.karnetyKlubowicza || [])];
      const passIndex = updatedKarnety.findIndex((k: any) => k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
      // Zajęcia z dostępu dodatkowego (np. HYROX Kraków) nie zabrały wejścia – nie zwracamy go.
      const rd: Date = itemToUnregister.rawDate;
      const bezWejscia = !!dostepObejmujeZajecia(
        currentUser,
        itemToUnregister.rawClassTitle || '',
        `${rd.getFullYear()}-${String(rd.getMonth() + 1).padStart(2, '0')}-${String(rd.getDate()).padStart(2, '0')}`
      );
      let zwrocono = passIndex !== -1 && !bezWejscia;

      // wypis i zwrot wejścia robi baza (zapis_wypisz); gdy funkcji jeszcze nie ma – po staremu
      const wypis = await wypiszZZajecPrzezBaze(supabase, currentUser.id, [classKey], null, !bezWejscia, updatedKarnety, passIndex);
      if (wypis) {
        if (!wypis.ok) {
          alert(`Błąd podczas wypisywania: ${wypis.powod || 'błąd'}`);
          return;
        }
        zwrocono = !!wypis.zwrocono;
      } else {
        const { error } = await supabase
          .from('zapisy_zajec')
          .delete()
          .eq('class_key', classKey)
          .eq('klient_id', currentUser.id);

        if (error) {
          alert(`Błąd podczas wypisywania: ${error.message}`);
          return;
        }

        if (passIndex !== -1 && !bezWejscia) {
          const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10);
          const poczatkowe = parseInt(updatedKarnety[passIndex].poczatkoweWejsc || currentRemaining + 1, 10);
          if (!isNaN(currentRemaining)) {
            updatedKarnety[passIndex] = {
              ...updatedKarnety[passIndex],
              pozostaloWejsc: Math.min(poczatkowe, currentRemaining + 1)
            };
            await supabase.from('klienci').update({ karnetyKlubowicza: updatedKarnety }).eq('id', currentUser.id);
          }
        }
      }

      await Promise.allSettled([
        supabase.from('transakcje').insert([{
          klient_id: currentUser.id,
          typ_operacji: 'zajecia_wypis',
          class_key: classKey,
          opis: `${currentUser.firstName || 'Klubowicz'} - Samodzielne wypisanie z zajęć: ${itemToUnregister.zajecia} (${itemToUnregister.data}). ${bezWejscia ? 'Bez zwrotu wejścia (dostęp dodatkowy).' : zwrocono ? 'Zwrócono 1 wejście.' : 'Bez zwrotu wejścia.'}`
        }]),
        supabase.from('booking_logs').insert([{
          action_type: 'CANCEL_SUCCESS',
          status: 'SUCCESS',
          reason: `${currentUser.firstName || 'Klubowicz'} wypisał się z ${classKey} w widoku Moje Zapisy`,
          rule_applied: 'USER_CANCEL',
          payload: { klient_id: currentUser.id, class_key: classKey }
        }])
      ]);

      // Po wypisaniu: odwołanie przy zbyt małej liczbie osób albo awans z listy rezerwowej wykonuje baza
      // (funkcja automat_po_wypisie – ta sama co w grafiku; sama sprawdza warunki, zwraca wejścia i wpisy w historii).
      // Przeglądarka nie czyta już profili innych osób.
      const idZajec = String(classKey || '').replace(/_[^_]+$/, '');
      const rd2: Date = itemToUnregister.rawDate;
      const dataIso = `${rd2.getFullYear()}-${String(rd2.getMonth() + 1).padStart(2, '0')}-${String(rd2.getDate()).padStart(2, '0')}`;
      if (/^(j_)?[0-9]+$/.test(idZajec)) {
        const { data: poWypisie, error: poWypisieErr } = await supabase.rpc('automat_po_wypisie', { p_id: idZajec, p_data: dataIso, p_odwolanie: true });
        if (poWypisieErr) {
          console.error('Automaty po wypisie:', poWypisieErr.message);
        } else {
          for (const p of (((poWypisie as any)?.push || []) as any[])) {
            const ids = (p.ids || []).map((x: any) => Number(x)).filter((x: number) => !isNaN(x) && x > 0);
            if (ids.length === 0) continue;
            await authFetch('/api/push/send', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ clientIds: ids, payload: { title: p.title, body: p.body, url: '/' } }),
            }).catch(() => {});
          }
        }
      }

      setItemToUnregister(null);
      await loadData();
    } catch (err: any) {
      console.error("Błąd procedury wypisywania:", err);
      alert("Wystąpił błąd podczas wypisywania z zajęć.");
    } finally {
      setIsUnregistering(false);
    }
  };

  const getUserStatsForRange = useCallback((isYear: boolean, year: number, month?: number) => {
    const filtered = zapisyPrzeszle.filter(item => {
      const d = item.fullStartDateTime;
      if (d.getFullYear() !== year) return false;
      if (!isYear && d.getMonth() !== month) return false;
      return item.obecnosc === 'Obecny';
    });

    const count = filtered.length;
    const breakdown: Record<string, number> = {};
    filtered.forEach(item => {
      const type = item.rawClassTitle || 'Trening ogólny';
      breakdown[type] = (breakdown[type] || 0) + 1;
    });
    return { count, breakdown };
  }, [zapisyPrzeszle]);

  const userAbsenceBreakdown = useMemo(() => {
    const breakdown: Record<string, number> = {};
    zapisyNieobecne.forEach(item => {
      const type = item.rawClassTitle || 'Trening ogólny';
      breakdown[type] = (breakdown[type] || 0) + 1;
    });
    return { count: zapisyNieobecne.length, breakdown };
  }, [zapisyNieobecne]);

  const userStatsMonth = useMemo(() => getUserStatsForRange(false, statsYear, statsMonth), [getUserStatsForRange, statsYear, statsMonth]);
  const userStatsYear = useMemo(() => getUserStatsForRange(true, statsYear), [getUserStatsForRange, statsYear]);

  const getGlobalRanking = useCallback((isYear: boolean, year: number, month?: number) => {
    const results: Record<string, number> = {};
    allUsersAttendance.forEach(u => {
      const validRecords = u.records.filter((r: any) => {
        if (r.date.getFullYear() !== year) return false;
        if (!isYear && r.date.getMonth() !== month) return false;
        return true;
      });
      if (validRecords.length > 0) {
        results[u.name] = validRecords.length;
      }
    });
    return Object.entries(results).sort((a: any, b: any) => b[1] - a[1]);
  }, [allUsersAttendance]);

  const getGlobalRankingQuarter = useCallback((year: number, quarter: number) => {
    const startMonth = (quarter - 1) * 3;
    const endMonth = startMonth + 2;
    const results: Record<string, number> = {};
    allUsersAttendance.forEach(u => {
      const validRecords = u.records.filter((r: any) => {
        if (r.date.getFullYear() !== year) return false;
        const m = r.date.getMonth();
        if (m < startMonth || m > endMonth) return false;
        return true;
      });
      if (validRecords.length > 0) {
        results[u.name] = validRecords.length;
      }
    });
    return Object.entries(results).sort((a: any, b: any) => b[1] - a[1]);
  }, [allUsersAttendance]);

  const getGlobalRankingAllTime = useCallback(() => {
    const results: Record<string, number> = {};
    allUsersAttendance.forEach(u => {
      const validRecords = u.records;
      if (validRecords.length > 0) {
        results[u.name] = validRecords.length;
      }
    });
    return Object.entries(results).sort((a: any, b: any) => b[1] - a[1]);
  }, [allUsersAttendance]);

  const getGlobalAbsenceRankingAllTime = useCallback(() => {
    const results: Record<string, number> = {};
    allUsersAbsence.forEach(u => {
      const validRecords = u.records;
      if (validRecords.length > 0) {
        results[u.name] = validRecords.length;
      }
    });
    return Object.entries(results).sort((a: any, b: any) => b[1] - a[1]);
  }, [allUsersAbsence]);

  const rankingMonthData = useMemo(() => getGlobalRanking(false, rankingFilterYear, rankingFilterMonth), [getGlobalRanking, rankingFilterYear, rankingFilterMonth]);
  const rankingQuarterData = useMemo(() => getGlobalRankingQuarter(rankingFilterYear, rankingFilterQuarter), [getGlobalRankingQuarter, rankingFilterYear, rankingFilterQuarter]);
  const rankingYearData = useMemo(() => getGlobalRanking(true, rankingFilterYear), [getGlobalRanking, rankingFilterYear]);
  const rankingAllTimeData = useMemo(() => getGlobalRankingAllTime(), [getGlobalRankingAllTime]);
  const rankingAbsenceData = useMemo(() => getGlobalAbsenceRankingAllTime(), [getGlobalAbsenceRankingAllTime]);

  const filteredRankingMonth = useMemo(() => {
    const q = rankingSearchMonth.toLowerCase().trim();
    return rankingMonthData.map(([name, count], idx) => ({ name, count, position: idx + 1 })).filter(item => item.name.toLowerCase().includes(q));
  }, [rankingMonthData, rankingSearchMonth]);

  const filteredRankingQuarter = useMemo(() => {
    const q = rankingSearchQuarter.toLowerCase().trim();
    return rankingQuarterData.map(([name, count], idx) => ({ name, count, position: idx + 1 })).filter(item => item.name.toLowerCase().includes(q));
  }, [rankingQuarterData, rankingSearchQuarter]);

  const filteredRankingYear = useMemo(() => {
    const q = rankingSearchYear.toLowerCase().trim();
    return rankingYearData.map(([name, count], idx) => ({ name, count, position: idx + 1 })).filter(item => item.name.toLowerCase().includes(q));
  }, [rankingYearData, rankingSearchYear]);

  const filteredRankingAllTime = useMemo(() => {
    const q = rankingSearchAllTime.toLowerCase().trim();
    return rankingAllTimeData.map(([name, count], idx) => ({ name, count, position: idx + 1 })).filter(item => item.name.toLowerCase().includes(q));
  }, [rankingAllTimeData, rankingSearchAllTime]);

  const filteredRankingAbsence = useMemo(() => {
    const q = rankingSearchAbsence.toLowerCase().trim();
    return rankingAbsenceData.map(([name, count], idx) => ({ name, count, position: idx + 1 })).filter(item => item.name.toLowerCase().includes(q));
  }, [rankingAbsenceData, rankingSearchAbsence]);

  // Pomocnik do bezpiecznego podświetlania profilu bez błędów składniowych w JSX
  const currentUserNameClean = useMemo(() => {
    if (!currentUser) return '';
    return `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim().toLowerCase();
  }, [currentUser]);

  if (isLoading) {
    return <div className="p-16 text-center text-slate-400 font-bold uppercase tracking-widest text-xs">Ładowanie panelu klubowicza...</div>;
  }

  return (
    <div className="max-w-[1400px] mx-auto space-y-8 animate-in fade-in pb-20 font-sans antialiased text-slate-800">
      
      {!isOnlyRanking && (
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-200 pb-5">
          <div>
            <h1 className="text-xl font-black text-slate-900 tracking-tight">Panel Klubowicza</h1>
            <p className="text-xs text-slate-500 font-medium">Zarządzaj swoimi zapisami, sprawdzaj historię i śledź ranking klubowy.</p>
          </div>
          <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button 
              onClick={() => setActiveTab('zapisy')} 
              className={`px-5 py-2.5 rounded-lg font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ${activeTab === 'zapisy' ? 'bg-white text-sky-950 shadow-sm border border-slate-200/60' : 'text-slate-500 hover:text-slate-800'}`}
            >
              Moje Zapisy
            </button>
            <button 
              onClick={() => setActiveTab('ranking')} 
              className={`px-5 py-2.5 rounded-lg font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ${activeTab === 'ranking' ? 'bg-white text-sky-950 shadow-sm border border-slate-200/60' : 'text-slate-500 hover:text-slate-800'}`}
            >
              Ranking Klubowiczów
            </button>
          </div>
        </div>
      )}

      {isOnlyRanking && (
        <div className="border-b border-slate-200 pb-5">
          <h1 className="text-xl font-black text-slate-900 tracking-tight">Globalny Ranking Klubowiczów</h1>
          <p className="text-xs text-slate-500 font-medium">Zestawienie aktywności i frekwencji wszystkich klubowiczów w klubie.</p>
        </div>
      )}

      {activeTab === 'zapisy' && !isOnlyRanking ? (
        <div className="space-y-12">
          
          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <h2 className="text-[13px] font-black text-slate-400 uppercase tracking-widest">AKTYWNE ZAPISY NA ZAJĘCIA</h2>
              {zapisyNadchodzace.length > 4 && (
                <button 
                  onClick={() => setShowAllActive(!showAllActive)} 
                  className="text-xs font-bold text-sky-600 hover:text-sky-800 cursor-pointer uppercase tracking-wider"
                >
                  {showAllActive ? 'Zwiń listę ↑' : `Pokaż wszystkie (${zapisyNadchodzace.length}) ↓`}
                </button>
              )}
            </div>
            
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden text-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-max">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider text-[10px]">
                      <th className="py-4 px-5 w-12">#</th>
                      <th className="py-4 px-5">DATA ZAJĘĆ</th>
                      <th className="py-4 px-5">ZAJĘCIA</th>
                      <th className="py-4 px-5">KARNET</th>
                      <th className="py-4 px-5 text-right">AKCJA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {zapisyNadchodzace.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-400 font-medium">Brak nadchodzących zapisów na zajęcia.</td>
                      </tr>
                    ) : (
                      (showAllActive ? zapisyNadchodzace : zapisyNadchodzace.slice(0, 4)).map((item: any, index: number) => (
                        <tr key={item.id || index} className="hover:bg-slate-50/50 transition-colors">
                          <td className="py-4 px-5 font-medium text-slate-400">{index + 1}.</td>
                          <td className="py-4 px-5">
                            <div className="font-mono font-bold text-slate-900">{item.data}</div>
                            <div className="text-[10px] text-slate-500 font-semibold uppercase">{item.dzienTygodnia}</div>
                          </td>
                          <td className="py-4 px-5 font-bold text-sky-950">
                            {item.zajecia}
                            {item.statusZapisu === 'krzesełko' && (
                              <span className="ml-2 bg-blue-100 text-blue-900 text-[10px] font-black px-2 py-0.5 rounded border border-blue-200">
                                🪑 Krzesełko
                              </span>
                            )}
                          </td>
                          <td className="py-4 px-5 font-semibold text-slate-600">{item.karnet}</td>
                          <td className="py-4 px-5 text-right">
                            <button 
                              onClick={() => setItemToUnregister(item)} 
                              className="bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold px-3.5 py-2 rounded-xl transition-colors cursor-pointer border border-rose-200 shadow-sm uppercase tracking-wider text-[10px]"
                            >
                              Wypisz się
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <h2 className="text-[13px] font-black text-slate-400 uppercase tracking-widest">HISTORIA ZAPISÓW</h2>
              {zapisyPrzeszle.length > 3 && (
                <button 
                  onClick={() => setShowAllHistory(!showAllHistory)} 
                  className="text-xs font-bold text-sky-600 hover:text-sky-800 cursor-pointer uppercase tracking-wider"
                >
                  {showAllHistory ? 'Zwiń listę ↑' : `Pokaż wszystkie (${zapisyPrzeszle.length}) ↓`}
                </button>
              )}
            </div>
            
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden text-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-max">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider text-[10px]">
                      <th className="py-4 px-5 w-12">#</th>
                      <th className="py-4 px-5">DATA ZAJĘĆ</th>
                      <th className="py-4 px-5">ZAJĘCIA</th>
                      <th className="py-4 px-5">KARNET</th>
                      <th className="py-4 px-5">STATUS / OBECNOŚĆ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {zapisyPrzeszle.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-400 font-medium">Brak historii odbytych zajęć od początku istnienia konta.</td>
                      </tr>
                    ) : (
                      (showAllHistory ? zapisyPrzeszle : zapisyPrzeszle.slice(0, 3)).map((item: any, index: number) => (
                        <tr key={item.id || index} className="hover:bg-slate-50/50 transition-colors">
                          <td className="py-4 px-5 font-medium text-slate-400">{index + 1}.</td>
                          <td className="py-4 px-5">
                            <div className="font-mono font-bold text-slate-900">{item.data}</div>
                            <div className="text-[10px] text-slate-500 font-semibold uppercase">{item.dzienTygodnia}</div>
                          </td>
                          <td className="py-4 px-5 font-bold text-slate-900">{item.zajecia}</td>
                          <td className="py-4 px-5 text-slate-600">{item.karnet}</td>
                          <td className="py-4 px-5">
                            <span className={`font-bold px-2.5 py-1 rounded-md border text-[10px] ${
                              item.obecnosc === 'Obecny'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : item.obecnosc === 'Nieobecny'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}>
                              {item.obecnosc}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* PODSUMOWANIE NIEOBECNOŚCI WEDŁUG RODZAJÓW TRENINGÓW */}
          <div className="space-y-4 pt-2">
            <h2 className="text-[13px] font-black text-slate-400 uppercase tracking-widest">TWOJE STATYSTYKI NIEOBECNOŚCI</h2>
            
            <div className="bg-white border border-slate-200 p-6 rounded-2xl shadow-sm space-y-4 max-w-xl">
              <div className="flex justify-between items-center">
                <h3 className="font-black text-xs text-slate-900 uppercase tracking-wider">Nieobecności zaznaczone przez trenera</h3>
              </div>

              <div className="flex items-baseline gap-2 pt-2">
                <span className="text-4xl font-black text-rose-600">{userAbsenceBreakdown.count}</span>
                <span className="text-xs font-bold text-slate-500 uppercase">łącznie nieobecności (wszystkie terminy)</span>
              </div>

              <div className="border-t border-slate-100 pt-3 space-y-2">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Rozpiska według rodzajów zajęć:</div>
                {Object.keys(userAbsenceBreakdown.breakdown).length === 0 ? (
                  <div className="text-xs text-slate-400 italic">Brak odnotowanych nieobecności. Świetna frekwencja!</div>
                ) : (
                  <div className="space-y-1.5">
                    {Object.entries(userAbsenceBreakdown.breakdown).map(([typeName, countVal]: any) => (
                      <div key={typeName} className="flex justify-between items-center text-xs bg-slate-50 px-3 py-2 rounded-xl border border-slate-100">
                        <span className="font-bold text-slate-700">{typeName}</span>
                        <span className="bg-rose-100 text-rose-800 font-black px-2 py-0.5 rounded-md text-[11px]">{countVal}x</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* TWOJE STATYSTYKI TRENINGOWE */}
          <div className="space-y-4 pt-2">
            <h2 className="text-[13px] font-black text-slate-400 uppercase tracking-widest">TWOJE STATYSTYKI TRENINGOWE</h2>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              
              <div className="bg-white border border-slate-200 p-6 rounded-2xl shadow-sm space-y-4">
                <div className="flex justify-between items-center">
                  <h3 className="font-black text-xs text-slate-900 uppercase tracking-wider">Miesięczne podsumowanie</h3>
                  <select 
                    value={statsMonth}
                    onChange={(e) => setStatsMonth(parseInt(e.target.value, 10))}
                    className="bg-slate-50 border border-slate-200 text-xs font-bold rounded-lg px-2.5 py-1.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500 cursor-pointer"
                  >
                    {Array.from({ length: 12 }).map((_, mIdx) => (
                      <option key={mIdx} value={mIdx}>
                        {new Date(2026, mIdx, 1).toLocaleString('pl-PL', { month: 'long' }).toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-baseline gap-2 pt-2">
                  <span className="text-4xl font-black text-sky-600">{userStatsMonth.count}</span>
                  <span className="text-xs font-bold text-slate-500 uppercase">odbytych treningów (Obecny)</span>
                </div>

                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Rozpiska według rodzajów ćwiczeń:</div>
                  {Object.keys(userStatsMonth.breakdown).length === 0 ? (
                    <div className="text-xs text-slate-400 italic">Brak obecności w wybranym miesiącu.</div>
                  ) : (
                    <div className="space-y-1.5">
                      {Object.entries(userStatsMonth.breakdown).map(([typeName, countVal]: any) => (
                        <div key={typeName} className="flex justify-between items-center text-xs bg-slate-50 px-3 py-2 rounded-xl border border-slate-100">
                          <span className="font-bold text-slate-700">{typeName}</span>
                          <span className="bg-sky-100 text-sky-800 font-black px-2 py-0.5 rounded-md text-[11px]">{countVal}x</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-white border border-slate-200 p-6 rounded-2xl shadow-sm space-y-4">
                <div className="flex justify-between items-center">
                  <h3 className="font-black text-xs text-slate-900 uppercase tracking-wider">Roczne podsumowanie</h3>
                  <select 
                    value={statsYear}
                    onChange={(e) => setStatsYear(parseInt(e.target.value, 10))}
                    className="bg-slate-50 border border-slate-200 text-xs font-bold rounded-lg px-2.5 py-1.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500 cursor-pointer"
                  >
                    {[new Date().getFullYear(), new Date().getFullYear() - 1, new Date().getFullYear() - 2].map(y => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>

                <div className="flex items-baseline gap-2 pt-2">
                  <span className="text-4xl font-black text-sky-600">{userStatsYear.count}</span>
                  <span className="text-xs font-bold text-slate-500 uppercase">odbytych treningów w roku {statsYear}</span>
                </div>

                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Rozpiska według rodzajów ćwiczeń:</div>
                  {Object.keys(userStatsYear.breakdown).length === 0 ? (
                    <div className="text-xs text-slate-400 italic">Brak obecności w wybranym roku.</div>
                  ) : (
                    <div className="space-y-1.5">
                      {Object.entries(userStatsYear.breakdown).map(([typeName, countVal]: any) => (
                        <div key={typeName} className="flex justify-between items-center text-xs bg-slate-50 px-3 py-2 rounded-xl border border-slate-100">
                          <span className="font-bold text-slate-700">{typeName}</span>
                          <span className="bg-sky-100 text-sky-800 font-black px-2 py-0.5 rounded-md text-[11px]">{countVal}x</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

            </div>
          </div>

        </div>
      ) : (
        
        <div className="space-y-6 animate-in fade-in">
          
          {!isOnlyRanking && (
            <div>
              <h2 className="text-[13px] font-black text-slate-400 uppercase tracking-widest">GLOBALNY RANKING KLUBOWICZÓW</h2>
              <p className="text-xs text-slate-500 mt-1">Zestawienie najbardziej aktywnych klubowiczów na podstawie obecności potwierdzonych przez trenera.</p>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-6 items-start">
            
            {/* Tabela 1: Ranking Miesięczny */}
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6 space-y-4">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">🏆 Miesięczny</h3>
                  {filteredRankingMonth.length > 10 && (
                    <span className="bg-sky-100 text-sky-900 font-bold text-[10px] px-2 py-0.5 rounded-full">
                      Razem: {filteredRankingMonth.length}
                    </span>
                  )}
                </div>
                <select 
                  value={rankingFilterMonth}
                  onChange={(e) => setRankingFilterMonth(parseInt(e.target.value, 10))}
                  className="bg-slate-50 border border-slate-200 text-xs font-bold rounded-xl px-3 py-2 text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500 cursor-pointer"
                >
                  {Array.from({ length: 12 }).map((_, mIdx) => (
                    <option key={mIdx} value={mIdx}>
                      {new Date(2026, mIdx, 1).toLocaleString('pl-PL', { month: 'short' }).toUpperCase()} {rankingFilterYear}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <input 
                  type="text"
                  placeholder="🔍 Wyszukaj..."
                  value={rankingSearchMonth}
                  onChange={(e) => setRankingSearchMonth(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-xs rounded-xl px-3.5 py-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div className="overflow-x-auto text-xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider text-[10px]">
                      <th className="py-3 px-3 w-12">#</th>
                      <th className="py-3 px-3">Klubowicz</th>
                      <th className="py-3 px-3 text-right">Obecności</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {filteredRankingMonth.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-8 text-center text-slate-400">Brak wyników.</td>
                      </tr>
                    ) : (
                      (showAllRankingMonth ? filteredRankingMonth : filteredRankingMonth.slice(0, 10)).map((item: any, idx: number) => {
                        const isMe = currentUserNameClean && item.name.toLowerCase() === currentUserNameClean;
                        return (
                          <tr key={idx} className={`hover:bg-slate-50/50 transition-colors ${isMe ? 'bg-sky-50/80 font-bold' : ''}`}>
                            <td className="py-3.5 px-3 font-mono font-bold text-slate-500">
                              {item.position === 1 ? '🥇' : item.position === 2 ? '🥈' : item.position === 3 ? '🥉' : `${item.position}.`}
                            </td>
                            <td className="py-3.5 px-3 font-bold text-slate-900 truncate max-w-[120px]" title={item.name}>{item.name}</td>
                            <td className="py-3.5 px-3 text-right font-black text-sky-600 text-sm">{item.count}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {filteredRankingMonth.length > 10 && (
                <div className="pt-2 border-t border-slate-100 text-center">
                  <button
                    onClick={() => setShowAllRankingMonth(!showAllRankingMonth)}
                    className="text-xs font-bold text-sky-600 hover:text-sky-800 transition-colors cursor-pointer uppercase tracking-wider"
                  >
                    {showAllRankingMonth ? 'Zwiń ↑' : `Pokaż wszystkie (${filteredRankingMonth.length}) ↓`}
                  </button>
                </div>
              )}
            </div>

            {/* Tabela 2: Ranking Kwartalny */}
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6 space-y-4">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">📈 Kwartalny</h3>
                  {filteredRankingQuarter.length > 10 && (
                    <span className="bg-sky-100 text-sky-900 font-bold text-[10px] px-2 py-0.5 rounded-full">
                      Razem: {filteredRankingQuarter.length}
                    </span>
                  )}
                </div>
                <select 
                  value={rankingFilterQuarter}
                  onChange={(e) => setRankingFilterQuarter(parseInt(e.target.value, 10))}
                  className="bg-slate-50 border border-slate-200 text-xs font-bold rounded-xl px-3 py-2 text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500 cursor-pointer"
                >
                  <option value={1}>I KW {rankingFilterYear}</option>
                  <option value={2}>II KW {rankingFilterYear}</option>
                  <option value={3}>III KW {rankingFilterYear}</option>
                  <option value={4}>IV KW {rankingFilterYear}</option>
                </select>
              </div>

              <div>
                <input 
                  type="text"
                  placeholder="🔍 Wyszukaj..."
                  value={rankingSearchQuarter}
                  onChange={(e) => setRankingSearchQuarter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-xs rounded-xl px-3.5 py-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div className="overflow-x-auto text-xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider text-[10px]">
                      <th className="py-3 px-3 w-12">#</th>
                      <th className="py-3 px-3">Klubowicz</th>
                      <th className="py-3 px-3 text-right">Obecności</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {filteredRankingQuarter.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-8 text-center text-slate-400">Brak wyników.</td>
                      </tr>
                    ) : (
                      (showAllRankingQuarter ? filteredRankingQuarter : filteredRankingQuarter.slice(0, 10)).map((item: any, idx: number) => {
                        const isMe = currentUserNameClean && item.name.toLowerCase() === currentUserNameClean;
                        return (
                          <tr key={idx} className={`hover:bg-slate-50/50 transition-colors ${isMe ? 'bg-sky-50/80 font-bold' : ''}`}>
                            <td className="py-3.5 px-3 font-mono font-bold text-slate-500">
                              {item.position === 1 ? '🥇' : item.position === 2 ? '🥈' : item.position === 3 ? '🥉' : `${item.position}.`}
                            </td>
                            <td className="py-3.5 px-3 font-bold text-slate-900 truncate max-w-[120px]" title={item.name}>{item.name}</td>
                            <td className="py-3.5 px-3 text-right font-black text-sky-600 text-sm">{item.count}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {filteredRankingQuarter.length > 10 && (
                <div className="pt-2 border-t border-slate-100 text-center">
                  <button
                    onClick={() => setShowAllRankingQuarter(!showAllRankingQuarter)}
                    className="text-xs font-bold text-sky-600 hover:text-sky-800 transition-colors cursor-pointer uppercase tracking-wider"
                  >
                    {showAllRankingQuarter ? 'Zwiń ↑' : `Pokaż wszystkie (${filteredRankingQuarter.length}) ↓`}
                  </button>
                </div>
              )}
            </div>

            {/* Tabela 3: Ranking Roczny */}
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6 space-y-4">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">🌟 Roczny</h3>
                  {filteredRankingYear.length > 10 && (
                    <span className="bg-sky-100 text-sky-900 font-bold text-[10px] px-2 py-0.5 rounded-full">
                      Razem: {filteredRankingYear.length}
                    </span>
                  )}
                </div>
                <select 
                  value={rankingFilterYear}
                  onChange={(e) => setRankingFilterYear(parseInt(e.target.value, 10))}
                  className="bg-slate-50 border border-slate-200 text-xs font-bold rounded-xl px-3 py-2 text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500 cursor-pointer"
                >
                  {[new Date().getFullYear(), new Date().getFullYear() - 1, new Date().getFullYear() - 2].map(y => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>

              <div>
                <input 
                  type="text"
                  placeholder="🔍 Wyszukaj..."
                  value={rankingSearchYear}
                  onChange={(e) => setRankingSearchYear(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-xs rounded-xl px-3.5 py-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div className="overflow-x-auto text-xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider text-[10px]">
                      <th className="py-3 px-3 w-12">#</th>
                      <th className="py-3 px-3">Klubowicz</th>
                      <th className="py-3 px-3 text-right">Obecności</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {filteredRankingYear.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-8 text-center text-slate-400">Brak wyników.</td>
                      </tr>
                    ) : (
                      (showAllRankingYear ? filteredRankingYear : filteredRankingYear.slice(0, 10)).map((item: any, idx: number) => {
                        const isMe = currentUserNameClean && item.name.toLowerCase() === currentUserNameClean;
                        return (
                          <tr key={idx} className={`hover:bg-slate-50/50 transition-colors ${isMe ? 'bg-sky-50/80 font-bold' : ''}`}>
                            <td className="py-3.5 px-3 font-mono font-bold text-slate-500">
                              {item.position === 1 ? '🥇' : item.position === 2 ? '🥈' : item.position === 3 ? '🥉' : `${item.position}.`}
                            </td>
                            <td className="py-3.5 px-3 font-bold text-slate-900 truncate max-w-[120px]" title={item.name}>{item.name}</td>
                            <td className="py-3.5 px-3 text-right font-black text-sky-600 text-sm">{item.count}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {filteredRankingYear.length > 10 && (
                <div className="pt-2 border-t border-slate-100 text-center">
                  <button
                    onClick={() => setShowAllRankingYear(!showAllRankingYear)}
                    className="text-xs font-bold text-sky-600 hover:text-sky-800 transition-colors cursor-pointer uppercase tracking-wider"
                  >
                    {showAllRankingYear ? 'Zwiń ↑' : `Pokaż wszystkie (${filteredRankingYear.length}) ↓`}
                  </button>
                </div>
              )}
            </div>

            {/* Tabela 4: Ranking Ogólny (Wszech czasów) */}
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6 space-y-4">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">🔥 Ogólny</h3>
                  {filteredRankingAllTime.length > 10 && (
                    <span className="bg-sky-100 text-sky-900 font-bold text-[10px] px-2 py-0.5 rounded-full">
                      Razem: {filteredRankingAllTime.length}
                    </span>
                  )}
                </div>
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider px-2 py-1 bg-slate-50 rounded-lg border border-slate-200">
                  Wszech czasów
                </div>
              </div>

              <div>
                <input 
                  type="text"
                  placeholder="🔍 Wyszukaj..."
                  value={rankingSearchAllTime}
                  onChange={(e) => setRankingSearchAllTime(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-xs rounded-xl px-3.5 py-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div className="overflow-x-auto text-xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider text-[10px]">
                      <th className="py-3 px-3 w-12">#</th>
                      <th className="py-3 px-3">Klubowicz</th>
                      <th className="py-3 px-3 text-right">Obecności</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {filteredRankingAllTime.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-8 text-center text-slate-400">Brak wyników.</td>
                      </tr>
                    ) : (
                      (showAllRankingAllTime ? filteredRankingAllTime : filteredRankingAllTime.slice(0, 10)).map((item: any, idx: number) => {
                        const isMe = currentUserNameClean && item.name.toLowerCase() === currentUserNameClean;
                        return (
                          <tr key={idx} className={`hover:bg-slate-50/50 transition-colors ${isMe ? 'bg-sky-50/80 font-bold' : ''}`}>
                            <td className="py-3.5 px-3 font-mono font-bold text-slate-500">
                              {item.position === 1 ? '🥇' : item.position === 2 ? '🥈' : item.position === 3 ? '🥉' : `${item.position}.`}
                            </td>
                            <td className="py-3.5 px-3 font-bold text-slate-900 truncate max-w-[120px]" title={item.name}>{item.name}</td>
                            <td className="py-3.5 px-3 text-right font-black text-sky-600 text-sm">{item.count}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {filteredRankingAllTime.length > 10 && (
                <div className="pt-2 border-t border-slate-100 text-center">
                  <button
                    onClick={() => setShowAllRankingAllTime(!showAllRankingAllTime)}
                    className="text-xs font-bold text-sky-600 hover:text-sky-800 transition-colors cursor-pointer uppercase tracking-wider"
                  >
                    {showAllRankingAllTime ? 'Zwiń ↑' : `Pokaż wszystkie (${filteredRankingAllTime.length}) ↓`}
                  </button>
                </div>
              )}
            </div>

            {/* Tabela 5: Ranking Nieobecności */}
            <div className="bg-white border border-rose-200 rounded-2xl shadow-sm p-6 space-y-4">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-rose-100 pb-4">
                <div className="flex items-center gap-2">
                  <h3 className="font-black text-sm text-rose-950 uppercase tracking-wider">❌ Nieobecności</h3>
                  {filteredRankingAbsence.length > 10 && (
                    <span className="bg-rose-100 text-rose-900 font-bold text-[10px] px-2 py-0.5 rounded-full">
                      Razem: {filteredRankingAbsence.length}
                    </span>
                  )}
                </div>
                <div className="text-[10px] font-bold text-rose-600 uppercase tracking-wider px-2 py-1 bg-rose-50 rounded-lg border border-rose-200">
                  Zestawienie
                </div>
              </div>

              <div>
                <input 
                  type="text"
                  placeholder="🔍 Wyszukaj..."
                  value={rankingSearchAbsence}
                  onChange={(e) => setRankingSearchAbsence(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-xs rounded-xl px-3.5 py-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>

              <div className="overflow-x-auto text-xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider text-[10px]">
                      <th className="py-3 px-3 w-12">#</th>
                      <th className="py-3 px-3">Klubowicz</th>
                      <th className="py-3 px-3 text-right">Nieobecności</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {filteredRankingAbsence.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-8 text-center text-slate-400">Brak nieobecności.</td>
                      </tr>
                    ) : (
                      (showAllRankingAbsence ? filteredRankingAbsence : filteredRankingAbsence.slice(0, 10)).map((item: any, idx: number) => {
                        const isMe = currentUserNameClean && item.name.toLowerCase() === currentUserNameClean;
                        return (
                          <tr key={idx} className={`hover:bg-slate-50/50 transition-colors ${isMe ? 'bg-rose-50/80 font-bold' : ''}`}>
                            <td className="py-3.5 px-3 font-mono font-bold text-slate-500">
                              {item.position === 1 ? '1.' : item.position === 2 ? '2.' : item.position === 3 ? '3.' : `${item.position}.`}
                            </td>
                            <td className="py-3.5 px-3 font-bold text-slate-900 truncate max-w-[120px]" title={item.name}>{item.name}</td>
                            <td className="py-3.5 px-3 text-right font-black text-rose-600 text-sm">{item.count}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {filteredRankingAbsence.length > 10 && (
                <div className="pt-2 border-t border-slate-100 text-center">
                  <button
                    onClick={() => setShowAllRankingAbsence(!showAllRankingAbsence)}
                    className="text-xs font-bold text-rose-600 hover:text-rose-800 transition-colors cursor-pointer uppercase tracking-wider"
                  >
                    {showAllRankingAbsence ? 'Zwiń ↑' : `Pokaż wszystkie (${filteredRankingAbsence.length}) ↓`}
                  </button>
                </div>
              )}
            </div>

          </div>

        </div>

      )}

      {/* MODAL POTWIERDZENIA WYPISANIA Z ZAJĘĆ */}
      {itemToUnregister && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">⚠️ Potwierdź wypisanie</h3>
              <button onClick={() => setItemToUnregister(null)} className="text-slate-400 font-bold hover:text-slate-700 cursor-pointer">✕</button>
            </div>
            
            <div className="space-y-3 text-xs text-slate-700">
              <p>Czy na pewno chcesz wypisać się z zajęć:</p>
              <div className="bg-sky-50 p-4 rounded-xl border border-sky-200 space-y-1">
                <div className="font-black text-sky-950 text-sm">{itemToUnregister.zajecia}</div>
                <div className="font-mono text-sky-800">Termin: {itemToUnregister.data} ({itemToUnregister.dzienTygodnia})</div>
              </div>
              <p className="text-[11px] text-slate-500">Operacja ta zwolni Twoje miejsce na liście i zwróci wejście na Twój karnet.</p>
            </div>

            <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
              <button 
                onClick={() => setItemToUnregister(null)} 
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-3 rounded-xl transition-colors cursor-pointer"
              >
                Anuluj
              </button>
              <button 
                onClick={handleConfirmWypisanie} 
                disabled={isUnregistering}
                className={`bg-rose-600 hover:bg-rose-700 text-white font-black px-6 py-3 rounded-xl uppercase transition-colors shadow-sm cursor-pointer ${isUnregistering ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                {isUnregistering ? 'Wypisywanie...' : 'Tak, wypisz się'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}