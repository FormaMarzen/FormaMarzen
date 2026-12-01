-- Ustawienie „Synchronizacja kalendarza” (menu profilu). Kod zapisywał je w tej kolumnie,
-- ale nie istniała – przełącznik po odświeżeniu wracał do „wyłączone”.
-- Brak wartości (NULL) = jak dotychczas (kalendarz pokazuje treningi).
-- Cofnięcie: alter table public.klienci drop column if exists ustawienia_kalendarza;
alter table public.klienci add column if not exists ustawienia_kalendarza jsonb;
