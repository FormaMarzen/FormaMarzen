import { supabase } from '@/app/raporty/klienci/supabase';

// fetch, który dołącza token zalogowanego użytkownika (nagłówek Authorization),
// żeby serwer mógł sprawdzić, kto wysyła żądanie.
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      headers.set('Authorization', `Bearer ${session.access_token}`);
    }
  } catch (e) {
    // Brak sesji nie może blokować wysyłki – żądanie idzie dalej bez tokenu
  }
  return fetch(input, { ...init, headers });
}
