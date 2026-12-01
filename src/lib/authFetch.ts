import { supabase } from '@/app/raporty/klienci/supabase';

// fetch, który dołącza token zalogowanego użytkownika (nagłówek Authorization),
// żeby serwer mógł sprawdzić, kto wysyła żądanie.
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const { data: { session } } = await supabase.auth.getSession();
  const headers = new Headers(init.headers);
  if (session?.access_token) {
    headers.set('Authorization', `Bearer ${session.access_token}`);
  }
  return fetch(input, { ...init, headers });
}
