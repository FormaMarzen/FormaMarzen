-- Zatwierdzenia poziomów bonusu klubowiczów (strona „Mój bonus”, widok administratora).
-- Kod aplikacji odczytywał i zapisywał tę kolumnę, ale nie istniała w bazie,
-- przez co zatwierdzenia zostawały tylko w pamięci jednej przeglądarki.
alter table public.club_booking_rules
  add column if not exists bonus_verified_tiers jsonb not null default '[]'::jsonb;
