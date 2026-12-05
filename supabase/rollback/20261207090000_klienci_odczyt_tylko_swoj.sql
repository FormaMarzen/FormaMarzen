-- Cofnięcie: supabase/migrations/20261207090000_klienci_odczyt_tylko_swoj.sql
-- (przywraca stan po etapie 1: zalogowani widzą i zmieniają wszystko, goście – nic)
do $$
declare
  t text;
  z text;
begin
  foreach t in array array['klienci', 'transakcje', 'autopay_transakcje'] loop
    foreach z in array array['_odczyt', '_zmiana', '_usuwanie', '_dodawanie_tymczasowo'] loop
      execute format('drop policy if exists %I on public.%I', t || z, t);
    end loop;
    execute format('drop policy if exists %I on public.%I', t || '_zalogowani_tymczasowo', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (true) with check (true)',
      t || '_zalogowani_tymczasowo', t);
  end loop;
end $$;
-- is_trener() i generate_client_referral_code() (security definer) mogą zostać – nie zmieniają dostępu.
