// Kto może zarządzać połączeniem Garmin danego zawodnika: administrator albo sam zawodnik z dostępem HYROX.
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { isAdminEmail } from '@/lib/admin';

export async function mozeZarzadzac(email: string, klientId: number): Promise<boolean> {
  if (!email || !klientId) return false;
  if (isAdminEmail(email)) return true;
  const db = supabaseSerwer();
  const { data: k } = await db.from('klienci').select('id, "E-mail"').eq('id', klientId).maybeSingle();
  if (!k || String(k['E-mail'] || '').trim().toLowerCase() !== email) return false;
  const { data: z } = await db.from('hyrox_zawodnicy').select('aktywny').eq('klient_id', klientId).maybeSingle();
  return !!z?.aktywny;
}
