// Powiadomienia push do wskazanych klubowiczów wysyłane przez serwer (bez zalogowanej osoby),
// np. przez automaty grafiku. Działa tak samo jak wysyłka „do wskazanych osób” w /api/push/send:
// urządzenia z profilu klubowicza i z tabeli push_subscriptions, wpis w historii powiadomień,
// usuwanie wygasłych urządzeń. TYLKO kod serwera.
import 'server-only';
import webpush from 'web-push';
import { supabaseSerwer } from '@/lib/supabaseSerwer';

type Tresc = { title: string; body: string; url?: string; typ?: string };

function jakoSubskrypcja(x: any): any | null {
  try {
    let s = typeof x === 'string' ? JSON.parse(x) : x;
    if (s?.subscription) s = typeof s.subscription === 'string' ? JSON.parse(s.subscription) : s.subscription;
    return s?.endpoint && s?.keys?.p256dh && s?.keys?.auth ? s : null;
  } catch {
    return null;
  }
}

/** Wysyła powiadomienie do klubowiczów o podanych numerach. Zwraca liczbę dostarczonych (błędy nie przerywają automatów). */
export async function wyslijPushDoKlientow(ids: Array<number | string>, tresc: Tresc): Promise<number> {
  try {
    const publicKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '').trim();
    const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
    let subject = (process.env.VAPID_SUBJECT || 'mailto:kontakt@formamarzen.pl').trim();
    if (!publicKey || !privateKey) return 0;
    if (!subject.startsWith('mailto:') && !subject.startsWith('http://') && !subject.startsWith('https://')) subject = `mailto:${subject}`;
    webpush.setVapidDetails(subject, publicKey, privateKey);

    const numery = Array.from(new Set(ids.map(Number).filter(n => !isNaN(n) && n > 0 && n !== 5000 && n !== 999999999)));
    if (!numery.length) return 0;

    const supabase = supabaseSerwer();
    const tytul = tresc.title || 'FORMA MARZEŃ';
    const typ = tresc.typ || 'PUSH';
    const url = tresc.url || '/';
    const teraz = () => new Date().toISOString();

    const { data: klienci } = await supabase
      .from('klienci')
      .select('id, push_subscription, "Imię", "Nazwisko", "E-mail"')
      .in('id', numery);

    const cele: Array<{ sub: any; odbiorca: string; id: number }> = [];
    const wpisy: any[] = [];
    const widziane = new Set<string>();

    for (const c of (klienci || []) as any[]) {
      const mail = String(c['E-mail'] || '').toLowerCase().trim();
      const pelna = `${c['Imię'] || ''} ${c['Nazwisko'] || ''}`.trim();
      const odbiorca = pelna ? (mail ? `${pelna} (${mail})` : pelna) : (mail || `Klubowicz #${c.id}`);

      const subs: any[] = [];
      const zProfilu = jakoSubskrypcja(c.push_subscription);
      if (zProfilu) subs.push(zProfilu);
      try {
        let q = supabase.from('push_subscriptions').select('*');
        q = mail ? q.or(`user_id.eq.${c.id},user_id.eq."${mail}"`) : q.eq('user_id', String(c.id));
        const { data: wiersze } = await q;
        for (const w of wiersze || []) {
          const s = jakoSubskrypcja(w);
          if (s) subs.push(s);
        }
      } catch {}

      let dodano = false;
      for (const s of subs) {
        if (widziane.has(s.endpoint)) continue;
        widziane.add(s.endpoint);
        cele.push({ sub: s, odbiorca, id: c.id });
        dodano = true;
      }
      if (!dodano) {
        wpisy.push({ odbiorca, odbiorca_id: c.id, tytul, tresc: tresc.body, typ, status: 'Brak aktywnej subskrypcji lub brak kluczy P256DH/Auth', created_at: teraz() });
      }
    }

    const ladunek = JSON.stringify({
      title: tytul, body: tresc.body, url, icon: '/icon-192x192.png', badge: '/icon-192x192.png',
      data: { url, dateOfArrival: Date.now() },
    });

    let dostarczone = 0;
    await Promise.allSettled(cele.map(async (cel) => {
      try {
        await webpush.sendNotification(cel.sub, ladunek, { TTL: 86400, urgency: 'high' });
        dostarczone++;
        wpisy.push({ odbiorca: cel.odbiorca, odbiorca_id: cel.id, tytul, tresc: tresc.body, typ, status: 'Wysłano', created_at: teraz() });
      } catch (err: any) {
        const wygasla = err?.statusCode === 404 || err?.statusCode === 410;
        if (wygasla) {
          await supabase.from('klienci').update({ push_subscription: null }).eq('id', cel.id);
          await supabase.from('push_subscriptions').delete().eq('subscription->>endpoint', cel.sub.endpoint);
        }
        wpisy.push({
          odbiorca: cel.odbiorca, odbiorca_id: cel.id, tytul, tresc: tresc.body, typ,
          status: wygasla ? 'Brak aktywnej subskrypcji (Wygasła)' : `Błąd wysyłki: ${err?.statusCode || err?.message}`,
          created_at: teraz(),
        });
      }
    }));

    if (wpisy.length) await supabase.from('historia_powiadomien').insert(wpisy);
    return dostarczone;
  } catch (e) {
    console.error('[AUTOMATY PUSH] Błąd wysyłki:', e);
    return 0;
  }
}
