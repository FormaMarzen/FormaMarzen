-- COFNIĘCIE: ponowne włączenie naliczania odznak (razem z ZAKLADKA_* = true w src/lib/funkcjeKlubu.ts).

alter table public.zapisy_zajec enable trigger trg_auto_pierwszy_krok;
alter table public.zapisy_zajec enable trigger trg_sprawdz_odznaki_zapisy;
alter table public.klub_wyzwania enable trigger trg_sprawdz_odznaki_wyzwanie;
