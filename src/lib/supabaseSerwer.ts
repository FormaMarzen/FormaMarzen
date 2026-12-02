// Połączenie z bazą z uprawnieniami serwera (klucz SUPABASE_SERVICE_ROLE_KEY z Vercela).
// TYLKO do użycia w kodzie serwera (src/app/api/...). Nigdy w komponentach przeglądarki.
import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let klient: SupabaseClient | null = null;

export function supabaseSerwer(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) throw new Error('Brak klucza serwera (SUPABASE_SERVICE_ROLE_KEY).');
  if (!klient) klient = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return klient;
}

// Kto wywołuje (na podstawie tokenu logowania z nagłówka Authorization)
export async function ktoWywoluje(request: Request): Promise<{ email: string } | null> {
  const naglowek = request.headers.get('authorization') || '';
  const token = naglowek.toLowerCase().startsWith('bearer ') ? naglowek.slice(7).trim() : '';
  if (!token) return null;
  try {
    const { data, error } = await supabaseSerwer().auth.getUser(token);
    if (error || !data?.user?.email) return null;
    return { email: data.user.email.trim().toLowerCase() };
  } catch {
    return null;
  }
}
