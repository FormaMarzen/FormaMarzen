-- Cofnięcie: supabase/migrations/20261206120000_klienci_bez_dostepu_dla_gosci.sql
-- (przywraca stan sprzed zmiany: tabele otwarte także dla niezalogowanych)
do $$
declare
  t text;
begin
  foreach t in array array['klienci', 'transakcje', 'zapisy_zajec', 'autopay_transakcje'] loop
    execute format('drop policy if exists %I on public.%I', t || '_zalogowani_tymczasowo', t);
    execute format('alter table public.%I disable row level security', t);
    execute format('grant all on table public.%I to anon', t);
  end loop;
end $$;
drop function if exists public.zapisy_publiczne(text[]);
