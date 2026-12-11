import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const supabase = createClient(supabaseUrl, supabaseKey);

const SYSTEM_CHAT_ID = 5000;

function extractXmlTag(xml: string, tag: string): string {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match ? match[1].trim() : '';
}

// TRYB WERYFIKACJI PŁATNOŚCI AUTOPAY
// false = tryb obserwacji: wynik sprawdzenia podpisu i kwoty jest tylko ZAPISYWANY (gateway_response.itn_weryfikacja),
//         płatności są przetwarzane jak dotąd – zero ryzyka dla klientów.
// true  = tryb blokady: komunikaty bez poprawnego podpisu lub z niezgodną kwotą są odrzucane.
// Włączone 02.12.2026: wszystkie prawdziwe płatności w trybie obserwacji miały podpis_ok, serviceID_ok i kwota_ok = true.
// Awaryjny powrót do obserwacji: zmienić na false (jedna linia).
const AUTOPAY_ITN_ENFORCE = true;

function parseLegacyBody(rawBody: string): { orderID: string; paymentStatus: string; amount: string } {
  try {
    if (rawBody.trim().startsWith('{')) {
      const j = JSON.parse(rawBody);
      return {
        orderID: String(j.OrderID || j.orderID || j.order_id || ''),
        paymentStatus: String(j.PaymentStatus || j.paymentStatus || j.status || ''),
        amount: String(j.Amount || j.amount || '')
      };
    }
  } catch (e) {}
  const params = new URLSearchParams(rawBody);
  return {
    orderID: params.get('OrderID') || params.get('orderID') || '',
    paymentStatus: params.get('PaymentStatus') || params.get('paymentStatus') || '',
    amount: params.get('Amount') || params.get('amount') || ''
  };
}

// Wyciąga XML komunikatu ITN: z pola `transactions` (base64) albo z surowego XML. Inne formaty → null.
function extractItnXml(rawBody: string): string | null {
  const trimmed = rawBody.trim();
  if (trimmed.startsWith('<')) return trimmed;
  const base64Transactions = new URLSearchParams(rawBody).get('transactions');
  if (!base64Transactions) return null;
  const xml = Buffer.from(base64Transactions, 'base64').toString('utf8').trim();
  return xml.startsWith('<') ? xml : null;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

// Podpis ITN wg specyfikacji Autopay: SHA-256 z wartości wszystkich pól (w kolejności występowania,
// z pominięciem pustych i samego `hash`), połączonych separatorem, z kluczem współdzielonym na końcu.
function verifyItnHash(xml: string, hashKey: string, separator: string): boolean {
  const receivedHash = extractXmlTag(xml, 'hash').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(receivedHash)) return false;

  const values: string[] = [];
  const leafRegex = /<([A-Za-z0-9_]+)(?:\s[^>]*)?>([^<]*)<\/\1>/g;
  let match: RegExpExecArray | null;
  while ((match = leafRegex.exec(xml)) !== null) {
    if (match[1].toLowerCase() === 'hash') continue;
    const value = decodeXmlEntities(match[2].trim());
    if (value !== '') values.push(value);
  }
  values.push(hashKey);

  const computed = crypto.createHash('sha256').update(values.join(separator), 'utf8').digest('hex');
  return crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(receivedHash));
}

// Zapisuje odrzucony komunikat przy transakcji, żeby administrator mógł go sprawdzić (i w razie potrzeby rozliczyć ręcznie).
async function recordRejectedItn(orderID: string, powod: string, rawBody: string) {
  try {
    const { data: tx } = await supabase
      .from('autopay_transakcje')
      .select('gateway_response')
      .eq('order_id', orderID)
      .maybeSingle();
    if (!tx) return;
    const odrzucone = Array.isArray(tx.gateway_response?.itn_odrzucone) ? tx.gateway_response.itn_odrzucone : [];
    await supabase
      .from('autopay_transakcje')
      .update({
        gateway_response: {
          ...(tx.gateway_response || {}),
          itn_odrzucone: [...odrzucone.slice(-4), { powod, at: new Date().toISOString(), body: rawBody.slice(0, 4000) }]
        }
      })
      .eq('order_id', orderID);
  } catch (e) {
    console.error('[Autopay Webhook] Nie udało się zapisać odrzuconego ITN:', e);
  }
}

// AUTOMATYCZNA WERYFIKACJA POLECENIA AMBASADORA PRZY OPŁACIE ONLINE (ODPORNA NA BRAK REKORDU STARTOWEGO)
async function evaluateAmbassadorReferralInWebhook(
  klientId: number, 
  clientName: string, 
  passName: string, 
  totalPassPrice: number
) {
  try {
    // 1. Zabezpieczenie przed dublowaniem: sprawdzamy, czy to polecenie zostało już wcześniej zaliczone
    const { data: existingConfirmed } = await supabase
      .from('referrals')
      .select('id')
      .eq('referred_client_id', klientId)
      .eq('status', 'confirmed')
      .maybeSingle();

    if (existingConfirmed) {
      return;
    }

    // 2. Szukamy istniejącego rekordu w tabeli referrals
    const { data: existingRef } = await supabase
      .from('referrals')
      .select('id, referrer_id, status')
      .eq('referred_client_id', klientId)
      .maybeSingle();

    let targetReferrerId: number | null = existingRef?.referrer_id || null;
    let refRecordId: number | null = existingRef?.id || null;

    // 3. Jeśli nie ma rekordu w referrals, sprawdzamy powiązanie w tabeli klienci
    if (!targetReferrerId) {
      const { data: klientData } = await supabase
        .from('klienci')
        .select('referred_by')
        .eq('id', klientId)
        .maybeSingle();

      if (klientData?.referred_by) {
        targetReferrerId = Number(klientData.referred_by);
      }
    }

    // Jeśli klient nie jest z polecenia, przerywamy
    if (!targetReferrerId) {
      return;
    }

    // 4. Pobieramy minimalną kwotę kwalifikującą z ambassador_settings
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
    } catch (e) {}

    const isQualified = totalPassPrice >= minPrice;
    const newStatus = isQualified ? 'confirmed' : 'disqualified';

    // 5. Zapis lub aktualizacja w tabeli referrals
    if (refRecordId) {
      await supabase
        .from('referrals')
        .update({
          referrer_id: targetReferrerId,
          pass_name: passName,
          pass_price: totalPassPrice,
          is_qualified: isQualified,
          status: newStatus
        })
        .eq('id', refRecordId);
    } else {
      await supabase
        .from('referrals')
        .insert([{
          referrer_id: targetReferrerId,
          referred_client_id: klientId,
          pass_name: passName,
          pass_price: totalPassPrice,
          is_qualified: isQualified,
          status: newStatus,
          created_at: new Date().toISOString()
        }]);
    }

    // 6. Powiadomienie na czacie dla osoby polecającej
    if (isQualified && targetReferrerId) {
      await supabase.from('czat_wiadomosci').insert([{
        nadawca_id: SYSTEM_CHAT_ID,
        nadawca_nazwa: 'Program Ambasador',
        odbiorca_id: targetReferrerId,
        tresc: `🎉 Świetna wiadomość! Twój polecony znajomy (${clientName}) opłacił swój pierwszy karnet: "${passName}" za ${totalPassPrice.toFixed(2)} PLN. Polecenie zostało pomyślnie zaliczone do Twoich nagród Ambasadora!`,
        przeczytana: false,
        created_at: new Date().toISOString()
      }]);
    }
  } catch (err) {
    console.error('[Autopay Webhook Referral Error]:', err);
  }
}

async function sendPushToAdmins(title: string, body: string, url: string = '/raporty/klienci') {
  try {
    const publicKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '').trim();
    const privateKey = (process.env.VAPID_KEY_PRIVATE || process.env.VAPID_PRIVATE_KEY || '').trim();
    let subject = (process.env.VAPID_SUBJECT || 'mailto:kontakt@formamarzen.pl').trim();

    if (!publicKey || !privateKey) {
      console.error('[WebPush Error - Autopay Webhook] Brak kluczy VAPID w środowisku.');
      return;
    }

    if (!subject.startsWith('mailto:') && !subject.startsWith('http://') && !subject.startsWith('https://')) {
      subject = `mailto:${subject}`;
    }

    webpush.setVapidDetails(subject, publicKey, privateKey);

    const targetsToSend: Array<{ subObj: any; name: string; id: number | null }> = [];
    const seenEndpoints = new Set<string>();

    const addSub = (rawSub: any, name: string, id: number | null) => {
      if (!rawSub) return;
      let cleanSub = rawSub;
      if (typeof cleanSub === 'string') {
        try { cleanSub = JSON.parse(cleanSub); } catch (e) { return; }
      }
      if (cleanSub?.subscription) {
        cleanSub = typeof cleanSub.subscription === 'string' ? JSON.parse(cleanSub.subscription) : cleanSub.subscription;
      }
      if (!cleanSub?.endpoint || !cleanSub?.keys?.p256dh || !cleanSub?.keys?.auth) return;

      if (!seenEndpoints.has(cleanSub.endpoint)) {
        seenEndpoints.add(cleanSub.endpoint);
        targetsToSend.push({ subObj: cleanSub, name, id });
      }
    };

    // 1. Sprawdzenie dedykowanej tabeli push_subscriptions
    const { data: adminSubs } = await supabase
      .from('push_subscriptions')
      .select('*')
      .or('role.eq.admin,user_id.eq.maciejklaput@gmail.com');

    if (adminSubs && adminSubs.length > 0) {
      for (const row of adminSubs) {
        addSub((row as any).subscription || row, 'Administrator', null);
      }
    }

    // 2. Sprawdzenie tabeli klienci dla administratora
    const { data: adminClients } = await supabase
      .from('klienci')
      .select('id, push_subscription, "Imię", "Nazwisko", "E-mail", rola')
      .or('rola.eq.admin,"E-mail".ilike.%admin%,"Imię".eq.Maciej,"E-mail".ilike.%maciejklaput%');

    if (adminClients && adminClients.length > 0) {
      for (const rawClient of adminClients) {
        const c = rawClient as any;
        const adminName = `${c['Imię'] || c.imie || 'Admin'} ${c['Nazwisko'] || c.nazwisko || ''}`.trim();
        if (c.push_subscription) {
          addSub(c.push_subscription, adminName, c.id);
        }

        const { data: extraSubs } = await supabase
          .from('push_subscriptions')
          .select('*')
          .eq('user_id', String(c.id));

        if (extraSubs && extraSubs.length > 0) {
          for (const s of extraSubs) {
            addSub((s as any).subscription || s, adminName, c.id);
          }
        }
      }
    }

    if (targetsToSend.length === 0) {
      console.warn('[WebPush Autopay] Nie odnaleziono zarejestrowanych urządzeń administratora.');
      return;
    }

    const payload = JSON.stringify({
      title,
      body,
      url,
      icon: '/icon-192x192.png',
      badge: '/icon-192x192.png',
      data: { url, dateOfArrival: Date.now() }
    });

    const pushOptions = {
      TTL: 86400,
      urgency: 'high' as const,
    };

    const logEntries: any[] = [];

    await Promise.allSettled(
      targetsToSend.map(async (target) => {
        try {
          await webpush.sendNotification(target.subObj, payload, pushOptions);
          logEntries.push({
            odbiorca: target.name,
            odbiorca_id: target.id,
            tytul: title,
            tresc: body,
            typ: 'PUSH_AUTOPAY_ADMIN',
            status: 'Wysłano',
            created_at: new Date().toISOString()
          });
        } catch (err: any) {
          console.error(`[WebPush Error for ${target.name}]:`, err?.message || err);
          logEntries.push({
            odbiorca: target.name,
            odbiorca_id: target.id,
            tytul: title,
            tresc: body,
            typ: 'PUSH_AUTOPAY_ADMIN',
            status: `Błąd wysyłki: ${err?.statusCode || err?.message}`,
            created_at: new Date().toISOString()
          });
        }
      })
    );

    if (logEntries.length > 0) {
      await supabase.from('historia_powiadomien').insert(logEntries);
    }
  } catch (err) {
    console.error('[WebPush Fatal Error - Autopay Webhook]:', err);
  }
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    console.log('[Autopay Webhook Received Body]:', rawBody);

    // BEZPIECZEŃSTWO: komunikaty ITN od Autopay przychodzą jako XML (pole `transactions` w base64 albo surowy XML).
    const xmlContent = extractItnXml(rawBody);

    let orderID = '';
    let paymentStatus = '';
    let amount = '';
    let itnServiceId = '';

    if (xmlContent) {
      orderID = extractXmlTag(xmlContent, 'orderID');
      paymentStatus = extractXmlTag(xmlContent, 'paymentStatus');
      amount = extractXmlTag(xmlContent, 'amount');
      itnServiceId = extractXmlTag(xmlContent, 'serviceID');
    } else if (!AUTOPAY_ITN_ENFORCE) {
      // Tryb obserwacji: dawne formaty (JSON / formularz) nadal obsługiwane, ale oznaczane jako podejrzane
      const legacy = parseLegacyBody(rawBody);
      orderID = legacy.orderID;
      paymentStatus = legacy.paymentStatus;
      amount = legacy.amount;
    } else {
      console.error('[Autopay Webhook] Odrzucono: nieobsługiwany format komunikatu');
      return new NextResponse('Nieprawidłowy komunikat', { status: 400 });
    }

    if (!orderID) {
      console.error('[Autopay Webhook] Brak OrderID');
      return new NextResponse('Brak OrderID', { status: 400 });
    }

    // BEZPIECZEŃSTWO: weryfikacja podpisu (hash) – tylko Autopay zna wspólny klucz,
    // więc tylko on może wygenerować poprawny podpis.
    const hashKey = (process.env.AUTOPAY_HASH_KEY || '').trim();
    const separator = (process.env.AUTOPAY_HASH_SEPARATOR || '|').trim();
    const expectedServiceId = (process.env.AUTOPAY_SERVICE_ID || '220522').trim();

    const signatureValid = !!xmlContent && hashKey !== '' && verifyItnHash(xmlContent, hashKey, separator);
    const serviceValid = !!xmlContent && itnServiceId === expectedServiceId;

    const itnCheck: Record<string, any> = {
      tryb: AUTOPAY_ITN_ENFORCE ? 'blokada' : 'obserwacja',
      format_xml: !!xmlContent,
      podpis_ok: signatureValid,
      serviceID_ok: serviceValid,
      sprawdzono: new Date().toISOString()
    };

    if (!signatureValid || !serviceValid) {
      if (AUTOPAY_ITN_ENFORCE) {
        console.error(`[Autopay Webhook] ODRZUCONO komunikat dla ${orderID}: podpis=${signatureValid}, serviceID=${serviceValid}`);
        await recordRejectedItn(orderID, signatureValid ? 'zly_serviceID' : 'zly_podpis', rawBody);
        return new NextResponse('Nieprawidłowy podpis', { status: 400 });
      }
      console.warn(`[Autopay Webhook] UWAGA (tryb obserwacji) ${orderID}: podpis=${signatureValid}, serviceID=${serviceValid}`);
      itnCheck.surowy_komunikat = rawBody.slice(0, 4000);
    }

    // 1. Pobranie rekordu transakcji Autopay
    const { data: transakcja, error: fetchErr } = await supabase
      .from('autopay_transakcje')
      .select('*')
      .eq('order_id', orderID)
      .single();

    if (fetchErr || !transakcja) {
      console.error(`[Autopay Webhook] Transakcja nie znaleziona: ${orderID}`);
      const xmlNotFound = `<?xml version="1.0" encoding="UTF-8"?><confirmation><status>CONFIRMED</status></confirmation>`;
      return new NextResponse(xmlNotFound, { status: 200, headers: { 'Content-Type': 'application/xml' } });
    }

    // Zabezpieczenie przed powtórnym przetworzeniem tego samego orderID
    if (transakcja.status === 'success') {
      const xmlAlreadySuccess = `<?xml version="1.0" encoding="UTF-8"?><confirmation><status>CONFIRMED</status></confirmation>`;
      return new NextResponse(xmlAlreadySuccess, { status: 200, headers: { 'Content-Type': 'application/xml' } });
    }

    // Zabezpieczenie przed dublowaniem w tabeli transakcje
    const { data: existingTransakcja } = await supabase
      .from('transakcje')
      .select('id')
      .eq('klient_id', transakcja.user_id)
      .ilike('opis', `%${orderID}%`)
      .maybeSingle();

    if (existingTransakcja) {
      await supabase
        .from('autopay_transakcje')
        .update({ status: 'success' })
        .eq('order_id', orderID);

      const xmlAlreadyProcessed = `<?xml version="1.0" encoding="UTF-8"?><confirmation><status>CONFIRMED</status></confirmation>`;
      return new NextResponse(xmlAlreadyProcessed, { status: 200, headers: { 'Content-Type': 'application/xml' } });
    }

    const isSuccess = paymentStatus.toUpperCase() === 'SUCCESS' || paymentStatus.toUpperCase() === 'SUCCESSFUL';
    const isFailure = paymentStatus.toUpperCase() === 'FAILURE' || paymentStatus.toUpperCase() === 'FAILED';

    // BEZPIECZEŃSTWO: kwota faktycznie zapłacona w Autopay musi zgadzać się z kwotą zapisaną przy starcie płatności
    if (isSuccess) {
      const paidAmount = Number(amount);
      const expectedAmount = Number(transakcja.amount);
      const amountValid = Number.isFinite(paidAmount) && Number.isFinite(expectedAmount) && Math.abs(paidAmount - expectedAmount) <= 0.005;
      itnCheck.kwota_ok = amountValid;
      if (!amountValid) {
        if (AUTOPAY_ITN_ENFORCE) {
          console.error(`[Autopay Webhook] ODRZUCONO ${orderID}: kwota z Autopay ${amount} ≠ oczekiwana ${transakcja.amount}`);
          await recordRejectedItn(orderID, 'niezgodna_kwota', rawBody);
          return new NextResponse('Niezgodna kwota', { status: 400 });
        }
        console.warn(`[Autopay Webhook] UWAGA (tryb obserwacji) ${orderID}: kwota ${amount} ≠ ${transakcja.amount}`);
        itnCheck.surowy_komunikat = rawBody.slice(0, 4000);
      }
    }

    if (isSuccess) {
      const rawNum = Number(transakcja.amount) || Number(amount) || 0;
      const transactionAmount = Math.abs(rawNum);
      const metadata = transakcja.gateway_response?.metadata || {};
      const gatewayResponse = transakcja.gateway_response || {};
      let rozliczenieKarnetu: Record<string, any> | null = null;

      // 2. Pobranie danych klienta
      const { data: rawKlient } = await supabase
        .from('klienci')
        .select('*')
        .eq('id', transakcja.user_id)
        .single();

      const klient = rawKlient as any;
      const clientName = klient
        ? `${klient['Imię'] || klient.imie || ''} ${klient['Nazwisko'] || klient.nazwisko || ''}`.trim()
        : 'Klubowicz';

      // A. OBSŁUGA ZAMÓWIENIA ZE SKLEPU KLUBOWEGO
      if (transakcja.type === 'shop_order' || transakcja.type === 'sklep_zakup') {
        const zamowienieId = gatewayResponse.zamowienie_id || metadata.order_db_id || metadata.zamowienie_id;
        let targetOrderId = zamowienieId;

        if (targetOrderId) {
          await supabase
            .from('orders')
            .update({ status: 'opłacone' })
            .eq('id', targetOrderId);
        } else {
          const customerEmail = gatewayResponse.email || (klient ? (klient['E-mail'] || klient.email) : '');
          if (customerEmail) {
            const { data: latestOrder } = await supabase
              .from('orders')
              .select('id')
              .eq('customer_email', customerEmail.toLowerCase().trim())
              .eq('status', 'oczekuje')
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle();

            if (latestOrder) {
              targetOrderId = latestOrder.id;
              await supabase
                .from('orders')
                .update({ status: 'opłacone' })
                .eq('id', latestOrder.id);
            }
          }
        }

        if (targetOrderId) {
          const { data: items } = await supabase
            .from('order_items')
            .select('product_id, quantity')
            .eq('order_id', targetOrderId);

          if (items && items.length > 0) {
            for (const it of items) {
              if (it.product_id && it.quantity) {
                const { data: currentProduct } = await supabase
                  .from('products')
                  .select('stock')
                  .eq('id', it.product_id)
                  .maybeSingle();

                if (currentProduct && typeof currentProduct.stock === 'number') {
                  const updatedStock = Math.max(0, currentProduct.stock - it.quantity);
                  await supabase
                    .from('products')
                    .update({ 
                      stock: updatedStock, 
                      updated_at: new Date().toISOString() 
                    })
                    .eq('id', it.product_id);
                }
              }
            }
          }
        }

        await supabase.from('transakcje').insert([{
          klient_id: transakcja.user_id,
          typ_operacji: 'sklep_autopay',
          kwota: transactionAmount,
          opis: `Zakup w sklepie klubowym: Zamówienie #${targetOrderId ? String(targetOrderId).slice(0, 8) : orderID} (Autopay online, Zamówienie: ${orderID})`,
          kwota_autopay: transactionAmount,
          kwota_portfel: 0,
          kod_rabatowy: metadata.kod_rabatowy || metadata.kodRabatowy || null,
          rabat_kwota: Number(metadata.rabat_kwota || metadata.rabatKwota || 0) || 0
        }]);

        await sendPushToAdmins(
          'Nowe zamówienie w sklepie! 🛍️',
          `${clientName} opłacił(a) zamówienie w sklepie klubowym (${transactionAmount.toFixed(2)} PLN)`,
          '/sklep'
        );

      // B. OBSŁUGA ZAKUPU ODZIEŻY KLUBOWEJ
      } else if (transakcja.type === 'tshirt_purchase' || transakcja.type === 'odziez_zakup') {
        const kampaniaId = gatewayResponse.kampania_id || metadata.kampania_id;
        const zamowienieId = gatewayResponse.zamowienie_id || metadata.zamowienie_id;
        const wariant = gatewayResponse.wariant || metadata.wariant || '';
        const rozmiar = gatewayResponse.rozmiar || metadata.rozmiar || '';

        let targetOrder: any = null;

        if (zamowienieId) {
          const { data: ord } = await supabase
            .from('odziez_zamowienia')
            .update({
              status_platnosci: 'oplacone',
              oplacone_at: new Date().toISOString(),
              admin_odczytane: false
            })
            .eq('id', zamowienieId)
            .select()
            .maybeSingle();
          targetOrder = ord;
        } else {
          const { data: ord } = await supabase
            .from('odziez_zamowienia')
            .update({
              status_platnosci: 'oplacone',
              oplacone_at: new Date().toISOString(),
              admin_odczytane: false
            })
            .eq('autopay_order_id', orderID)
            .select()
            .maybeSingle();
          targetOrder = ord;
        }

        const effectiveCampId = kampaniaId || targetOrder?.kampania_id;

        if (effectiveCampId) {
          const { data: camp } = await supabase
            .from('odziez_kampanie')
            .select('*')
            .eq('id', effectiveCampId)
            .single();

          if (camp) {
            const { count } = await supabase
              .from('odziez_zamowienia')
              .select('*', { count: 'exact', head: true })
              .eq('kampania_id', effectiveCampId)
              .eq('status_platnosci', 'oplacone');

            const paidCount = count || 0;
            const minOsob = camp.min_osob || 10;

            if (paidCount >= minOsob && !camp.min_osiagniete_at && camp.status === 'aktywny') {
              const now = new Date();
              const minOsiagniete = now.toISOString();
              const deadline = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

              await supabase
                .from('odziez_kampanie')
                .update({
                  min_osiagniete_at: minOsiagniete,
                  koniec_zamowien_at: deadline
                })
                .eq('id', camp.id);
            }
          }
        }

        await supabase.from('transakcje').insert([{
          klient_id: transakcja.user_id,
          typ_operacji: 'odziez_autopay',
          kwota: transactionAmount,
          opis: `Zamówienie odzieży klubowej: ${wariant} ${rozmiar ? `(${rozmiar})` : ''} (Autopay online, Zamówienie: ${orderID})`,
          kwota_autopay: transactionAmount,
          kwota_portfel: 0,
          kod_rabatowy: metadata.kod_rabatowy || metadata.kodRabatowy || null,
          rabat_kwota: Number(metadata.rabat_kwota || metadata.rabatKwota || 0) || 0
        }]);

        await sendPushToAdmins(
          'Opłacono koszulkę klubową! 👕',
          `${clientName} opłacił(a) koszulkę: ${wariant} ${rozmiar ? `(${rozmiar})` : ''} (${transactionAmount.toFixed(2)} PLN)`,
          '/odziez'
        );

      // C. OBSŁUGA OPŁACENIA KOSZULKI NA WYDARZENIE
      } else if (transakcja.type === 'koszulka_fee') {
        const wydarzenieId = gatewayResponse.wydarzenie_id || metadata.wydarzenie_id;

        if (wydarzenieId) {
          const { data: eventData } = await supabase
            .from('wydarzenia')
            .select('id, tytul, koszulki_zamowienia, koszulki_cena')
            .eq('id', wydarzenieId)
            .single();

          // BEZPIECZEŃSTWO: koszulka opłacona tylko, gdy wpłata pokrywa cenę zapisaną w wydarzeniu
          const cenaKoszulki = Number(String(eventData?.koszulki_cena || '').replace(/[^0-9.,]/g, '').replace(',', '.')) || 0;
          if (eventData && (cenaKoszulki <= 0 || transactionAmount + 0.005 < cenaKoszulki)) {
            console.error(`[Autopay Webhook] Koszulka ${orderID}: wpłata ${transactionAmount} PLN nie pokrywa ceny ${cenaKoszulki} PLN`);
            await sendPushToAdmins(
              'Sprawdź płatność za koszulkę ⚠️',
              `${clientName} zapłacił(a) ${transactionAmount.toFixed(2)} PLN za koszulkę na „${eventData.tytul}”, a cena to ${cenaKoszulki.toFixed(2)} PLN. Koszulka nie została oznaczona jako opłacona.`,
              '/wydarzenia'
            );
          } else if (eventData) {
            const userEmail = (klient?.['E-mail'] || klient?.email || transakcja.email || '').toLowerCase().trim();

            // W5: oznaczenie w bazie, z blokadą – zmienia tylko zamówienia tej osoby (zamówienie albo wpłata
            // z tej samej chwili nie zostaną nadpisane). Baza bez tej funkcji (przed wgraniem zmiany) – jak dotąd.
            const { error: bladOznaczenia } = await supabase.rpc('wydarzenie_koszulka_oplacona_online', {
              p_wydarzenie_id: eventData.id,
              p_klient_id: transakcja.user_id ? Number(transakcja.user_id) : null,
              p_email: userEmail
            });
            if (bladOznaczenia && (bladOznaczenia.code === 'PGRST202' || bladOznaczenia.code === '42883')) {
              const currentOrders: any[] = eventData.koszulki_zamowienia || [];
              const updatedOrders = currentOrders.map((order: any) => {
                const orderEmail = (order.email || '').toLowerCase().trim();
                const orderId = String(order.id || '');
                const matchesUser = (userEmail && orderEmail === userEmail) || (transakcja.user_id && orderId === String(transakcja.user_id));
                return matchesUser ? { ...order, status_platnosci: 'calosc' } : order;
              });
              await supabase
                .from('wydarzenia')
                .update({ koszulki_zamowienia: updatedOrders })
                .eq('id', eventData.id);
            } else if (bladOznaczenia) {
              console.error(`[Autopay Webhook] Koszulka ${orderID}: nie udało się oznaczyć opłaty:`, bladOznaczenia);
            }

            await supabase.from('transakcje').insert([{
              klient_id: transakcja.user_id,
              typ_operacji: 'koszulka_autopay',
              kwota: transactionAmount,
              opis: `Opłata za koszulkę treningową: ${eventData.tytul} (Autopay online, Zamówienie: ${orderID})`,
              kwota_autopay: transactionAmount,
              kwota_portfel: 0,
              kod_rabatowy: null,
              rabat_kwota: 0
            }]);

            await sendPushToAdmins(
              'Opłacono koszulkę treningową! 👕',
              `${clientName} opłacił(a) koszulkę na wydarzenie "${eventData.tytul}" (${transactionAmount.toFixed(2)} PLN)`,
              '/wydarzenia'
            );
          }
        }

      // D. OBSŁUGA WPISOWEGO NA WYZWANIE REDUKCJI
      } else if (transakcja.type === 'redukcja_fee') {
        const edycjaId = gatewayResponse.edycja_id || metadata.edycja_id;

        if (edycjaId && transakcja.user_id) {
          await supabase
            .from('klub_redukcja_uczestnicy')
            .update({ oplacone: true, metoda_platnosci: 'autopay' })
            .eq('edycja_id', edycjaId)
            .eq('klient_id', transakcja.user_id);

          await supabase.from('transakcje').insert([{
            klient_id: transakcja.user_id,
            typ_operacji: 'redukcja_fee_autopay',
            kwota: transactionAmount,
            opis: `Wpisowe na wyzwanie redukcji (Opłacono online Autopay, Zamówienie: ${orderID})`,
            kwota_autopay: transactionAmount,
            kwota_portfel: 0,
            kod_rabatowy: metadata.kod_rabatowy || metadata.kodRabatowy || null,
            rabat_kwota: Number(metadata.rabat_kwota || metadata.rabatKwota || 0) || 0
          }]);

          await sendPushToAdmins(
            'Wpisowe na redukcję opłacone! 🔥',
            `${clientName} opłacił(a) wpisowe na wyzwanie redukcji (${transactionAmount.toFixed(2)} PLN)`,
            '/analiza-formy'
          );
        }

      // D2. ZAPIS NA WYDARZENIE (zadatek albo całość) – rozlicza baza (wydarzenie_zapis_rozlicz): dane zapisu z chwili
      // startu płatności, status uczestnika, wpis w transakcjach, wiadomość na czacie. Raz na zamówienie.
      } else if (transakcja.type === 'wydarzenie_zapis') {
        const { data: wynikZapisu, error: bladZapisu } = await supabase.rpc('wydarzenie_zapis_rozlicz', { p_order_id: orderID });
        if (bladZapisu) {
          // np. funkcji jeszcze nie ma w bazie – płatność zostaje „pending”, Autopay ponowi komunikat
          throw new Error(`Rozliczenie zapisu na wydarzenie nie powiodło się: ${bladZapisu.message}`);
        }
        const wynik = (wynikZapisu || {}) as Record<string, unknown>;
        rozliczenieKarnetu = wynik;
        const tytul = String(wynik.tytul || metadata?.zapis?.tytul || 'wydarzenie');
        const rodzajWplaty = wynik.status === 'calosc' ? 'całość' : 'zadatek';
        if (wynik.ok && !wynik.juz_rozliczona && wynik.po_rezygnacji) {
          // W2: płatność przyszła po rezygnacji (przyjętej po starcie płatności) – zapis nie wraca, kwota do zwrotu
          await sendPushToAdmins(
            'Płatność po rezygnacji – do zwrotu ⚠️',
            `${clientName} zapłacił(a) ${transactionAmount.toFixed(2)} PLN za ${tytul} po rezygnacji – zapis nie wrócił. Do zwrotu: ${Number(wynik.do_zwrotu || 0).toFixed(2)} PLN (lista rezygnacji).`,
            '/wydarzenia'
          );
        } else if (wynik.ok && !wynik.juz_rozliczona) {
          await sendPushToAdmins(
            wynik.nadmiar ? 'Zapis na wydarzenie – brak miejsca w puli ⚠️' : 'Nowa wpłata za wydarzenie 🏕️',
            wynik.nadmiar
              ? `${clientName} opłacił(a) ${tytul} (${transactionAmount.toFixed(2)} PLN) po wygaśnięciu rezerwacji, a w puli zabrakło miejsca – sprawdź listę uczestników.`
              : `${clientName}: ${tytul} – ${rodzajWplaty} (${transactionAmount.toFixed(2)} PLN, online)`,
            '/wydarzenia'
          );
        } else if (!wynik.ok) {
          console.error(`[Autopay Webhook] Zapis na wydarzenie NIE rozliczony ${orderID}: ${wynik.powod}`);
          await sendPushToAdmins(
            'Płatność za wydarzenie – do sprawdzenia ⚠️',
            `${clientName}: płatność AutoPay ${transactionAmount.toFixed(2)} PLN za wydarzenie nie została rozliczona (${wynik.powod}). Sprawdź płatność ${orderID}.`,
            '/wydarzenia'
          );
        }

      // E/F. ZAKUP / PRZEDŁUŻENIE KARNETU I RATA UMOWY 12M PRZEZ AUTOPAY (etap 3e3)
      // Rozlicza baza (karnet_autopay_rozlicz): bierze dane zapisane przy starcie płatności, jeszcze raz sprawdza cenę
      // i rabaty na aktualnym profilu, część z portfela pobiera z aktualnego stanu. Gdy coś się już nie zgadza –
      // zapłacona kwota trafia do portfela klubowicza. Raz na zamówienie.
      } else if (transakcja.type === 'contract_installment' || transakcja.type === 'pass_purchase' || transakcja.type === 'pass_extend') {
        const { data: wynikRozliczenia, error: bladRozliczenia } = await supabase.rpc('karnet_autopay_rozlicz', { p_order_id: orderID });
        if (bladRozliczenia) {
          // np. funkcji jeszcze nie ma w bazie – płatność zostaje „pending”, Autopay ponowi komunikat
          throw new Error(`Rozliczenie karnetu nie powiodło się: ${bladRozliczenia.message}`);
        }
        const wynik = (wynikRozliczenia || {}) as Record<string, any>;
        rozliczenieKarnetu = wynik;
        if (klient && wynik.ok && !wynik.juz_rozliczona) {
          const nazwaKarnetu = String(wynik.nazwa || 'Karnet');
          const cenaKarnetu = Number(wynik.cena) || transactionAmount;
          if (wynik.umowa && transakcja.type !== 'pass_purchase') {
            await supabase.from('booking_logs').insert([{
              action_type: 'CONTRACT_PAID_AUTOPAY',
              status: 'SUCCESS',
              reason: `Klubowicz ID:${klient.id} opłacił ratę umowy online Autopay do ${wynik.waznyDo}. Rata: ${wynik.rata}.`,
              rule_applied: 'contract_autopay_settlement',
              payload: { klient_id: klient.id, amount: transactionAmount, wallet_deduction: Number(wynik.z_portfela) || 0, paid_until: wynik.waznyDo, order_id: orderID, rata: wynik.rata }
            }]);
          }

          // PROGRAM AMBASADOR: Ewaluacja pierwszego karnetu przy zakupie / przedłużeniu / racie online
          await evaluateAmbassadorReferralInWebhook(klient.id, clientName, nazwaKarnetu, cenaKarnetu);

          await sendPushToAdmins(
            wynik.umowa && transakcja.type !== 'pass_purchase'
              ? 'Opłacono ratę umowy 12M! 💳'
              : (transakcja.type === 'pass_extend' ? 'Przedłużono karnet! 💳' : 'Kupiono nowy karnet! 💳'),
            wynik.umowa && transakcja.type !== 'pass_purchase'
              ? `${clientName} opłacił(a) ratę umowy online Autopay (${transactionAmount.toFixed(2)} PLN, Rata: ${wynik.rata}, ważność do ${wynik.waznyDo})`
              : `${clientName} opłacił(a) karnet: ${nazwaKarnetu} (${transactionAmount.toFixed(2)} PLN)`,
            '/raporty/klienci'
          );
        } else if (!wynik.ok) {
          console.error(`[Autopay Webhook] Karnet NIE rozliczony ${orderID}: ${wynik.powod}`);
          await sendPushToAdmins(
            'Płatność za karnet – zwrot do portfela ⚠️',
            wynik.zwrot_do_portfela
              ? `${clientName}: płatność AutoPay ${transactionAmount.toFixed(2)} PLN nie została rozliczona (${wynik.powod}). Kwota trafiła do portfela klubowicza – sprawdź jego karnet.`
              : `${clientName}: płatność AutoPay ${transactionAmount.toFixed(2)} PLN nie została rozliczona (${wynik.powod}). Sprawdź płatność ${orderID}.`,
            '/raporty/klienci'
          );
        }

      // G. OBSŁUGA DOŁADOWANIA PORTFELA LUB SPŁATY ZADŁUŻENIA
      } else {
        if (klient) {
          const rawWalletStr = klient.Portfel || klient.portfel || '0.00 PLN';
          const isNegative = String(rawWalletStr).includes('-');
          let currentWalletNum = parseFloat(String(rawWalletStr).replace(/[^0-9.]/g, '')) || 0;
          if (isNegative) currentWalletNum = -Math.abs(currentWalletNum);

          const newWalletNum = currentWalletNum + transactionAmount;
          const formattedNewWallet = `${newWalletNum.toFixed(2)} PLN`;

          const clientWalletUpdate: Record<string, any> = { Portfel: formattedNewWallet };

          if (newWalletNum >= 0 && (klient.powodBlokady?.toLowerCase().includes('portfel') || klient.powodBlokady?.toLowerCase().includes('zadłużen') || klient.powodBlokady?.toLowerCase().includes('zadluzen'))) {
            clientWalletUpdate.blokadaDo = null;
            clientWalletUpdate.powodBlokady = null;
          }

          await supabase
            .from('klienci')
            .update(clientWalletUpdate)
            .eq('id', klient.id);

          await supabase.from('transakcje').insert([{
            klient_id: klient.id,
            typ_operacji: transakcja.type === 'wallet_settlement' ? 'splata_zadluzenia_autopay' : 'doladowanie_portfela_autopay',
            kwota: transactionAmount,
            opis: transakcja.type === 'wallet_settlement'
              ? `Spłata zadłużenia portfela (Opłacono online Autopay: ${transactionAmount.toFixed(2)} PLN, Zamówienie: ${orderID})`
              : `Doładowanie portfela klubowicza (Opłacono online Autopay: ${transactionAmount.toFixed(2)} PLN, Zamówienie: ${orderID})`,
            kwota_autopay: transactionAmount,
            kwota_portfel: 0,
            kod_rabatowy: null,
            rabat_kwota: 0
          }]);

          await sendPushToAdmins(
            transakcja.type === 'wallet_settlement' ? 'Spłata zadłużenia portfela 💰' : 'Doładowanie portfela 💰',
            `${clientName} dokonał(a) wpłaty na portfel w kwocie ${transactionAmount.toFixed(2)} PLN (Nowy stan: ${formattedNewWallet})`,
            '/raporty/klienci'
          );
        }
      }

      // 3. Aktualizacja statusu w tabeli autopay_transakcje
      await supabase
        .from('autopay_transakcje')
        .update({
          status: 'success',
          gateway_response: {
            ...transakcja.gateway_response,
            webhook_processed_at: new Date().toISOString(),
            raw_status: paymentStatus,
            itn_weryfikacja: itnCheck,
            ...(rozliczenieKarnetu ? { rozliczenie_wynik: rozliczenieKarnetu } : {})
          }
        })
        .eq('order_id', orderID);

    } else if (isFailure) {
      await supabase
        .from('autopay_transakcje')
        .update({
          status: 'failed',
          gateway_response: {
            ...transakcja.gateway_response,
            webhook_processed_at: new Date().toISOString(),
            raw_status: paymentStatus,
            itn_weryfikacja: itnCheck
          }
        })
        .eq('order_id', orderID);
    }

    const xmlResponse = `<?xml version="1.0" encoding="UTF-8"?><confirmation><status>CONFIRMED</status></confirmation>`;
    return new NextResponse(xmlResponse, { status: 200, headers: { 'Content-Type': 'application/xml' } });

  } catch (error: any) {
    console.error('[Autopay Webhook Fatal Error]:', error);
    const xmlErr = `<?xml version="1.0" encoding="UTF-8"?><confirmation><status>CONFIRMED</status></confirmation>`;
    return new NextResponse(xmlErr, { status: 500, headers: { 'Content-Type': 'application/xml' } });
  }
}
