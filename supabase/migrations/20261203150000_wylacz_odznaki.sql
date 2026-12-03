-- Decyzja właściciela (03.12.2026): zakładki „Wyniki klubowiczów” i „Wyzwania i Odznaki” są schowane
-- (src/lib/funkcjeKlubu.ts). Baza przestaje naliczać odznaki i wysyłać o nich wiadomości.
-- Wyłączamy (nie usuwamy) wyzwalacze, które przy każdym zapisie / obecności na zajęciach i przy wyzwaniach
-- przyznawały odznaki i wstawiały wiadomość „🎖️ Gratulacje! Zdobyłeś nową odznakę…” do czatu.
-- Zapisy na zajęcia i obecności działają bez zmian – wyłączamy tylko ten dodatek.
-- Przyznane wcześniej odznaki, wyniki i wyzwania zostają w bazie.
-- Cofnięcie: supabase/rollback/20261203150000_wylacz_odznaki.sql

alter table public.zapisy_zajec disable trigger trg_auto_pierwszy_krok;
alter table public.zapisy_zajec disable trigger trg_sprawdz_odznaki_zapisy;
alter table public.klub_wyzwania disable trigger trg_sprawdz_odznaki_wyzwanie;
