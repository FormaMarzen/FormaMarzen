// Adresy e-mail kont z uprawnieniami administratora.
// Jedno miejsce prawdy dla nowych zabezpieczeń (serwer i AuthGuard).
export const ADMIN_EMAILS = ['maciejklaput@gmail.com', 'maciejklaput@icloud.com'];

// Główne konto administratora (@gmail.com). Konto @icloud.com to profil klubowicza właściciela,
// który po zalogowaniu na konto główne jest z nim „połączony” (karnet, portfel itd.).
export const PRIMARY_ADMIN_EMAIL = 'maciejklaput@gmail.com';

// Wartość do zapytania .ilike() dopasowująca dokładnie ten e-mail (bez znaków specjalnych % i _).
export function exactEmailPattern(email: string): string {
  return email.trim().toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function isAdminEmail(email?: string | null): boolean {
  return !!email && ADMIN_EMAILS.includes(email.trim().toLowerCase());
}

// Ścieżki dostępne wyłącznie dla administratora.
export const ADMIN_PATH_PREFIXES = ['/raporty', '/ustawienia', '/komunikacja'];

export function isAdminPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return ADMIN_PATH_PREFIXES.some(prefix => lower === prefix || lower.startsWith(`${prefix}/`));
}
