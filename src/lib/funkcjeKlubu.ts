// Włączniki części aplikacji. Zmiana na `true` przywraca zakładkę (menu + strona).
// 03.12.2026 – decyzja właściciela: zakładki „Wyniki klubowiczów / Moje wyniki” oraz „Wyzwania i Odznaki”
// nie były używane przez klubowiczów, więc są schowane. Dane w bazie zostają bez zmian.
// Naliczanie odznak i powiadomienia o odznakach są wyłączone w bazie
// (supabase/migrations/20261203150000_wylacz_odznaki.sql).
export const ZAKLADKA_WYNIKI = false;
export const ZAKLADKA_WYZWANIA = false;
