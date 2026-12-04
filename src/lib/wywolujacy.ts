// Kto wywołuje trasę serwera – sprawdzane kluczem publicznym i tokenem zalogowanej osoby (bez klucza serwera).
// Połączenie „db” działa z uprawnieniami tej osoby (zasady RLS w bazie).
import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type Wywolujacy = { db: SupabaseClient; email: string };

export async function wywolujacy(request: Request): Promise<Wywolujacy | null> {
  const naglowek = request.headers.get('authorization') || '';
  const token = naglowek.toLowerCase().startsWith('bearer ') ? naglowek.slice(7).trim() : '';
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const klucz = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!token || !url || !klucz) return null;
  const db = createClient(url, klucz, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  try {
    const { data, error } = await db.auth.getUser(token);
    if (error || !data?.user?.email) return null;
    return { db, email: data.user.email.trim().toLowerCase() };
  } catch {
    return null;
  }
}
