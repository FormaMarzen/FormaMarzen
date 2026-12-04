-- Cofnięcie: supabase/migrations/20261205150000_hyrox_skrot.sql (HYROX – Skrót na iPhonie)
-- Dane już zapisane w hyrox_dane_dzienne / hyrox_profil zostają.
drop function if exists public.hyrox_skrot_zapisz(text, jsonb, jsonb, jsonb, text);
drop function if exists public.hyrox_skrot_wylacz(bigint);
drop function if exists public.hyrox_skrot_utworz(bigint);
drop function if exists public.hyrox_skrot_status(bigint);
drop table if exists public.hyrox_skrot_log;
drop table if exists public.hyrox_skrot;
