// Szyfrowanie „przepustek” Garmina (AES-256-GCM). Klucz szyfrujący jest wyprowadzany z klucza serwera,
// więc sama kopia bazy danych nie wystarczy do ich odczytania.
// Uwaga: po wymianie klucza serwera w Vercelu zawodnicy muszą ponownie połączyć Garmina.
import 'server-only';
import crypto from 'node:crypto';

function kluczSzyfrujacy(): Buffer {
  const tajny = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!tajny) throw new Error('Brak klucza serwera.');
  return Buffer.from(crypto.hkdfSync('sha256', tajny, 'forma-marzen', 'hyrox-garmin-tokeny', 32));
}

export function zaszyfruj(dane: unknown): string {
  const iv = crypto.randomBytes(12);
  const szyfr = crypto.createCipheriv('aes-256-gcm', kluczSzyfrujacy(), iv);
  const tresc = Buffer.concat([szyfr.update(JSON.stringify(dane), 'utf8'), szyfr.final()]);
  const tag = szyfr.getAuthTag();
  return ['v1', iv.toString('base64'), tag.toString('base64'), tresc.toString('base64')].join('.');
}

export function odszyfruj<T>(tekst: string): T {
  const [wersja, ivB, tagB, trescB] = String(tekst || '').split('.');
  if (wersja !== 'v1' || !ivB || !tagB || !trescB) throw new Error('Nieprawidłowy zapis przepustki.');
  const deszyfr = crypto.createDecipheriv('aes-256-gcm', kluczSzyfrujacy(), Buffer.from(ivB, 'base64'));
  deszyfr.setAuthTag(Buffer.from(tagB, 'base64'));
  const jawne = Buffer.concat([deszyfr.update(Buffer.from(trescB, 'base64')), deszyfr.final()]);
  return JSON.parse(jawne.toString('utf8')) as T;
}
