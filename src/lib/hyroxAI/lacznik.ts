// Klucze łącznika dla trenera AI: generowanie i rozpoznawanie (w bazie tylko odcisk SHA-256).
import 'server-only';
import crypto from 'node:crypto';
import { supabaseSerwer } from '@/lib/supabaseSerwer';

export const odcisk = (klucz: string) => crypto.createHash('sha256').update(klucz, 'utf8').digest('hex');

export function nowyKlucz(): string {
  return `fm_${crypto.randomBytes(32).toString('base64url')}`;
}

// Zwraca numer zawodnika dla poprawnego klucza (i aktywnego dostępu HYROX) albo null
export async function zawodnikDlaKlucza(klucz: string): Promise<number | null> {
  if (!/^fm_[A-Za-z0-9_-]{40,60}$/.test(klucz || '')) return null;
  const db = supabaseSerwer();
  const { data } = await db.from('hyrox_lacznik').select('klient_id, ostatnie_uzycie_at').eq('klucz_hash', odcisk(klucz)).maybeSingle();
  if (!data) return null;
  const { data: z } = await db.from('hyrox_zawodnicy').select('aktywny').eq('klient_id', data.klient_id).maybeSingle();
  if (!z?.aktywny) return null;
  const ost = data.ostatnie_uzycie_at ? new Date(data.ostatnie_uzycie_at).getTime() : 0;
  if (Date.now() - ost > 5 * 60 * 1000) {
    await db.from('hyrox_lacznik').update({ ostatnie_uzycie_at: new Date().toISOString() }).eq('klient_id', data.klient_id);
  }
  return Number(data.klient_id);
}
