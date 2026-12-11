-- Cofnięcie: Konto rodzinne – część 3 (ślad „X w imieniu Y” przy płatnościach i umowach).
-- Usuwa wyzwalacze i funkcje. Kolumny w_imieniu zostają (zapisany ślad to dowód, kto działał) – usuń je ręcznie
-- tylko, jeśli na pewno nie są potrzebne:
--   alter table public.transakcje drop column w_imieniu;  (i tak samo: autopay_transakcje, umowy, wydarzenia_umowy,
--   wydarzenia_aneksy, umowy_wypowiedzenia)
-- Uwaga: aplikacja (start płatności online) zapisuje w_imieniu tylko wtedy, gdy baza zwróci ślad – po cofnięciu
-- funkcji konto_rodzinne_w_imieniu płatności działają jak przed zmianą.
drop trigger if exists konto_rodzinne_slad on public.transakcje;
drop trigger if exists konto_rodzinne_slad on public.autopay_transakcje;
drop trigger if exists konto_rodzinne_slad_rozliczenia on public.autopay_transakcje;
drop trigger if exists konto_rodzinne_slad on public.umowy;
drop trigger if exists konto_rodzinne_slad on public.wydarzenia_umowy;
drop trigger if exists konto_rodzinne_slad on public.wydarzenia_aneksy;
drop trigger if exists konto_rodzinne_slad on public.umowy_wypowiedzenia;
drop function if exists public.konto_rodzinne_slad_wypowiedzenia();
drop function if exists public.konto_rodzinne_slad_podpisu();
drop function if exists public.konto_rodzinne_slad_rozliczenia();
drop function if exists public.konto_rodzinne_slad_platnosci();
drop function if exists public.konto_rodzinne_slad_transakcji();
drop function if exists public.konto_rodzinne_kwota(numeric);
drop function if exists public.konto_rodzinne_slad(jsonb, text, jsonb);
drop function if exists public.konto_rodzinne_zaufany_zapis();
drop function if exists public.konto_rodzinne_w_imieniu();
drop index if exists public.autopay_transakcje_w_imieniu;
notify pgrst, 'reload schema';
