// Adresy e-mail kont z uprawnieniami administratora.
// Jedno miejsce prawdy dla nowych zabezpieczeń (serwer i AuthGuard).
export const ADMIN_EMAILS = ['maciejklaput@gmail.com', 'maciejklaput@icloud.com'];

export function isAdminEmail(email?: string | null): boolean {
  return !!email && ADMIN_EMAILS.includes(email.trim().toLowerCase());
}

// Ścieżki dostępne wyłącznie dla administratora.
export const ADMIN_PATH_PREFIXES = ['/raporty', '/ustawienia', '/komunikacja'];

export function isAdminPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return ADMIN_PATH_PREFIXES.some(prefix => lower === prefix || lower.startsWith(`${prefix}/`));
}
