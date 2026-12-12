import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';

// Tabela płatności jest zamknięta dla niezalogowanych: zapis kluczem serwera (Vercel), a gdy go brak
// (np. lokalnie) – z uprawnieniami zalogowanej osoby (token z nagłówka Authorization).
function polaczenie(req: Request) {
  const kluczSerwera = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const auth = { persistSession: false, autoRefreshToken: false };
  if (kluczSerwera) return createClient(supabaseUrl, kluczSerwera, { auth });
  const naglowek = req.headers.get('authorization') || '';
  return createClient(supabaseUrl, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '', {
    auth,
    ...(naglowek ? { global: { headers: { Authorization: naglowek } } } : {}),
  });
}

// Płatności za karnety (zakup, przedłużenie, rata umowy) rozlicza baza (etap 3e3) – przed bankiem sprawdzamy je w bazie.
const TYPY_KARNETOW = ['pass_purchase', 'pass_extend', 'contract_installment'];

// Połączenie z uprawnieniami zalogowanej osoby (token z nagłówka) – do sprawdzenia, czyj to profil.
function polaczenieUzytkownika(naglowek: string) {
  return createClient(supabaseUrl, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: naglowek } },
  });
}

export async function POST(req: Request) {
  try {
    const supabase = polaczenie(req);
    const body = await req.json();
    const { 
      amount, 
      orderId, 
      userId, 
      description, 
      email, 
      type, 
      metadata, 
      wydarzenie_id, 
      edycja_id,
      kampania_id,
      zamowienie_id,
      rozmiar,
      wariant
    } = body;

    if (!amount || !orderId || !userId) {
      return NextResponse.json(
        { success: false, error: 'Brak wymaganych danych transakcji (amount, orderId, userId)' },
        { status: 400 }
      );
    }

    // BEZPIECZEŃSTWO: płatność tylko za swój profil (administrator widzi wszystkie profile)
    const naglowek = req.headers.get('authorization') || '';
    if (!/^Bearer\s+\S+/i.test(naglowek)) {
      return NextResponse.json({ success: false, error: 'Zaloguj się ponownie, aby rozpocząć płatność.' }, { status: 401 });
    }
    const uzytkownik = polaczenieUzytkownika(naglowek);
    const { data: profil } = await uzytkownik.from('klienci').select('id').eq('id', Number(userId)).maybeSingle();
    if (!profil) {
      return NextResponse.json({ success: false, error: 'Płatność dotyczy innego profilu.' }, { status: 403 });
    }

    // Konto rodzinne: gdy płaci osoba przełączona na cudze konto, zapisujemy kto naprawdę płacił (ustala baza z sesji).
    // Brak funkcji w bazie (chwila przed migracją) albo błąd – płatność bez śladu, jak dotąd.
    let wImieniu: Record<string, unknown> | null = null;
    try {
      const { data: slad, error: bladSladu } = await uzytkownik.rpc('konto_rodzinne_w_imieniu');
      if (!bladSladu && slad && typeof slad === 'object') wImieniu = slad as Record<string, unknown>;
    } catch {
      wImieniu = null;
    }

    // BEZPIECZEŃSTWO: karnet – cena, rabaty, kwota AutoPay i część z portfela sprawdzone w bazie przed bankiem
    if (TYPY_KARNETOW.includes(String(type || ''))) {
      const { data: sprawdzenie, error: bladSprawdzenia } = await uzytkownik.rpc('karnet_autopay_przygotuj', {
        p_klient_id: Number(userId),
        p_typ: String(type),
        p_dane: metadata?.rozliczenie ?? null,
        p_kwota: Math.round(Number(amount) * 100) / 100,
      });
      if (bladSprawdzenia) {
        console.error('[Autopay Init] Sprawdzenie karnetu nie powiodło się:', bladSprawdzenia);
        return NextResponse.json(
          { success: false, error: 'Płatność za karnet jest chwilowo niedostępna – spróbuj za kilka minut.' },
          { status: 503 }
        );
      }
      if (!sprawdzenie?.ok) {
        return NextResponse.json(
          { success: false, error: `Nie można rozpocząć płatności: ${sprawdzenie?.powod || 'nieprawidłowe dane'}` },
          { status: 400 }
        );
      }
    }

    // BEZPIECZEŃSTWO: koszulka na wydarzenie – kwota musi równać się cenie koszulki zapisanej w wydarzeniu
    if (String(type || '') === 'koszulka_fee') {
      const { data: sprawdzenie, error: bladSprawdzenia } = await uzytkownik.rpc('wydarzenie_koszulka_przygotuj', {
        p_wydarzenie_id: Number(wydarzenie_id) || 0,
        p_klient_id: Number(userId),
        p_kwota: Math.round(Number(amount) * 100) / 100,
      });
      if (bladSprawdzenia) {
        console.error('[Autopay Init] Sprawdzenie koszulki nie powiodło się:', bladSprawdzenia);
        return NextResponse.json(
          { success: false, error: 'Płatność za koszulkę jest chwilowo niedostępna – spróbuj za kilka minut.' },
          { status: 503 }
        );
      }
      if (!sprawdzenie?.ok) {
        return NextResponse.json(
          { success: false, error: `Nie można rozpocząć płatności: ${sprawdzenie?.powod || 'nieprawidłowe dane'}` },
          { status: 400 }
        );
      }
    }

    // BEZPIECZEŃSTWO: zapis na wydarzenie – własny zapis, kwota = zadatek albo pozostała kwota do całości (sprawdza baza);
    // dane zapisu do rozliczenia bierzemy z bazy, nie z przeglądarki
    let zapisSprawdzony: Record<string, unknown> | null = null;
    if (String(type || '') === 'wydarzenie_zapis') {
      const { data: sprawdzenie, error: bladSprawdzenia } = await uzytkownik.rpc('wydarzenie_platnosc_przygotuj', {
        p_uczestnik_id: Number(metadata?.uczestnik_id) || 0,
        p_rodzaj: String(metadata?.rodzaj || ''),
        p_kwota: Math.round(Number(amount) * 100) / 100,
      });
      if (bladSprawdzenia) {
        console.error('[Autopay Init] Sprawdzenie zapisu na wydarzenie nie powiodło się:', bladSprawdzenia);
        return NextResponse.json(
          { success: false, error: 'Płatność za wydarzenie jest chwilowo niedostępna – spróbuj za kilka minut.' },
          { status: 503 }
        );
      }
      if (!sprawdzenie?.ok || Number(sprawdzenie?.klient_id) !== Number(userId)) {
        return NextResponse.json(
          { success: false, error: `Nie można rozpocząć płatności: ${sprawdzenie?.powod || 'zapis dotyczy innego profilu'}` },
          { status: 400 }
        );
      }
      zapisSprawdzony = sprawdzenie as Record<string, unknown>;
    }

    // 1. Bezpieczny identyfikator OrderID (maksymalnie 32 znaki alfanumeryczne)
    const rawOrderId = String(orderId).replace(/[^a-zA-Z0-9-]/g, '');
    const safeOrderId = rawOrderId.length > 32 ? rawOrderId.substring(0, 32) : rawOrderId;

    // BEZPIECZEŃSTWO: sklep, odzież klubowa, wpisowe do wyzwania – kwota i zamówienie sprawdzone w bazie przed bankiem;
    // numery zamówienia / kampanii / edycji do rozliczenia bierzemy z bazy, nie z przeglądarki
    let zakupSprawdzony: Record<string, unknown> | null = null;
    const RODZAJE_ZAKUPOW: Record<string, 'sklep' | 'odziez' | 'redukcja'> = {
      shop_order: 'sklep', sklep_zakup: 'sklep', tshirt_purchase: 'odziez', odziez_zakup: 'odziez', redukcja_fee: 'redukcja',
    };
    const rodzajZakupu = RODZAJE_ZAKUPOW[String(type || '')];
    if (rodzajZakupu) {
      const idZakupu = rodzajZakupu === 'sklep' ? (zamowienie_id || metadata?.order_db_id || metadata?.zamowienie_id)
        : rodzajZakupu === 'odziez' ? safeOrderId
        : edycja_id;
      const { data: sprawdzenie, error: bladSprawdzenia } = await uzytkownik.rpc('zakup_autopay_przygotuj', {
        p_rodzaj: rodzajZakupu,
        p_id: String(idZakupu ?? ''),
        p_klient_id: Number(userId),
        p_kwota: Math.round(Number(amount) * 100) / 100,
      });
      if (bladSprawdzenia && (bladSprawdzenia.code === 'PGRST202' || bladSprawdzenia.code === '42883')) {
        // chwila między wdrożeniem strony a migracją – płatność jak dotąd
        console.warn('[Autopay Init] Brak funkcji zakup_autopay_przygotuj – płatność bez sprawdzenia kwoty');
      } else if (bladSprawdzenia) {
        console.error('[Autopay Init] Sprawdzenie zakupu nie powiodło się:', bladSprawdzenia);
        return NextResponse.json(
          { success: false, error: 'Płatność jest chwilowo niedostępna – spróbuj za kilka minut.' },
          { status: 503 }
        );
      } else if (!sprawdzenie?.ok) {
        return NextResponse.json(
          { success: false, error: `Nie można rozpocząć płatności: ${sprawdzenie?.powod || 'nieprawidłowe dane'}` },
          { status: 400 }
        );
      } else {
        zakupSprawdzony = sprawdzenie as Record<string, unknown>;
      }
    }

    const serviceId = (process.env.AUTOPAY_SERVICE_ID || '220522').trim();
    const hashKey = (process.env.AUTOPAY_HASH_KEY || '').trim();
    const separator = (process.env.AUTOPAY_HASH_SEPARATOR || '|').trim();
    const gatewayUrl = (process.env.AUTOPAY_URL || 'https://pay.autopay.eu/payment').trim();

    if (!serviceId || !hashKey) {
      return NextResponse.json(
        { success: false, error: 'Brak klucza AUTOPAY_SERVICE_ID lub AUTOPAY_HASH_KEY w konfiguracji Vercel' },
        { status: 500 }
      );
    }

    // 2. Format kwoty i podstawowe parametry walutowe
    const formattedAmount = Number(amount).toFixed(2);
    const currency = 'PLN';
    const gatewayId = '0';
    const customerEmail = (email || '').trim().toLowerCase();

    // 3. Czyszczenie opisu ze znaków specjalnych i polskich znaków diakrytycznych
    const cleanDescription = (description || `Platnosc Forma Marzen ${formattedAmount} PLN`)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9 ._-]/g, '')
      .trim()
      .substring(0, 100);

    // 4. Wyciągnięcie ID zamówienia ze sklepu (jeśli przekazano w metadata)
    // (sklep, odzież, wyzwanie: numery sprawdzone w bazie zastępują te z przeglądarki)
    const resolvedZamowienieId = zakupSprawdzony
      ? (zakupSprawdzony.zamowienie_id ? String(zakupSprawdzony.zamowienie_id) : null)
      : (zamowienie_id || metadata?.order_db_id || null);
    const resolvedKampaniaId = zakupSprawdzony ? (zakupSprawdzony.kampania_id ? String(zakupSprawdzony.kampania_id) : null) : (kampania_id || null);
    const resolvedEdycjaId = zakupSprawdzony ? (zakupSprawdzony.edycja_id ? Number(zakupSprawdzony.edycja_id) : null) : (edycja_id ? Number(edycja_id) : null);

    // 5. Budowa połączonych metadanych transakcji
    const combinedMetadata = {
      ...(metadata || {}),
      ...(String(type || '') === 'wydarzenie_zapis' ? { zapis: zapisSprawdzony } : {}),
      ...(zakupSprawdzony && rodzajZakupu === 'sklep' ? { order_db_id: resolvedZamowienieId } : {}),
      ...(wydarzenie_id ? { wydarzenie_id: Number(wydarzenie_id) } : {}),
      ...(resolvedEdycjaId ? { edycja_id: resolvedEdycjaId } : {}),
      ...(resolvedKampaniaId ? { kampania_id: resolvedKampaniaId } : {}),
      ...(resolvedZamowienieId ? { zamowienie_id: String(resolvedZamowienieId) } : {}),
      ...(rozmiar ? { rozmiar: String(rozmiar) } : {}),
      ...(wariant ? { wariant: String(wariant) } : {})
    };

    // 6. Zapis transakcji w tabeli autopay_transakcje ze statusem oczekującym
    const { error: dbError } = await supabase
      .from('autopay_transakcje')
      .insert([{
        user_id: Number(userId),
        amount: parseFloat(formattedAmount),
        status: 'pending',
        order_id: safeOrderId,
        type: type || 'wallet_topup',
        ...(wImieniu ? { w_imieniu: wImieniu } : {}),
        gateway_response: {
          opis: cleanDescription,
          email: customerEmail,
          wydarzenie_id: wydarzenie_id ? Number(wydarzenie_id) : null,
          edycja_id: resolvedEdycjaId,
          kampania_id: resolvedKampaniaId,
          zamowienie_id: resolvedZamowienieId || null,
          metadata: combinedMetadata,
          created_at: new Date().toISOString()
        }
      }]);

    if (dbError) {
      console.error('[Autopay Init DB Error]:', dbError);
      return NextResponse.json(
        { success: false, error: `Błąd bazy danych: ${dbError.message}` },
        { status: 500 }
      );
    }

    // 7. Wyliczenie sumy kontrolnej Hash SHA-256 zgodnie ze specyfikacją AutoPay
    const hashDataArray: string[] = [
      serviceId,
      safeOrderId,
      formattedAmount,
      cleanDescription,
      gatewayId,
      currency
    ];

    if (customerEmail) {
      hashDataArray.push(customerEmail);
    }

    hashDataArray.push(hashKey);

    const hashString = hashDataArray.join(separator);
    const hash = crypto.createHash('sha256').update(hashString, 'utf8').digest('hex');

    // 8. Pola formularza przekierowującego do bramki AutoPay
    const payload: Record<string, string> = {
      ServiceID: serviceId,
      OrderID: safeOrderId,
      Amount: formattedAmount,
      Description: cleanDescription,
      GatewayID: gatewayId,
      Currency: currency,
      Hash: hash
    };

    if (customerEmail) {
      payload.CustomerEmail = customerEmail;
    }

    return NextResponse.json({
      success: true,
      gatewayUrl,
      payload
    });

  } catch (error: any) {
    console.error('[Autopay Init Fatal Error]:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Wewnętrzny błąd serwera' },
      { status: 500 }
    );
  }
}
