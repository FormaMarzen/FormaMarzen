import { authFetch } from '@/lib/authFetch';

// Powiadomienie push do administratorów (np. nowa rejestracja, zakup).
// Serwer sam wyszukuje urządzenia administratorów i zapisuje wynik w historii powiadomień –
// przeglądarka nie czyta już tabeli urządzeń (push_subscriptions), bo po zabezpieczeniu bazy (RLS) nie ma do niej dostępu.
export function powiadomAdministratorow(title: string, body: string, url: string = '/raporty/klienci'): void {
  authFetch('/api/push/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sendToAdmins: true, payload: { title, body, url } }),
  }).catch(e => console.error('Błąd wysyłania powiadomienia do administratorów:', e));
}
