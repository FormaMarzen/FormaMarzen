-- Ochrona danych klientów, etap 1 (04.12.2026): tabele z danymi klientów i pieniędzmi zamknięte dla NIEZALOGOWANYCH.
-- Dotąd klucz publiczny aplikacji (widoczny w przeglądarce) pozwalał każdemu w internecie czytać i zmieniać:
-- klienci, transakcje, zapisy_zajec, autopay_transakcje.
-- Po zmianie:
--  * gość (anon) – brak dostępu do tych tabel,
--  * zalogowani – jak dotąd (tymczasowo; „tylko swój profil” to etap 2, po przełączeniu automatów na serwer),
--  * serwer (klucz serwera) i funkcje w bazie (security definer) – bez zmian.
-- Publiczny grafik i strona /rejestracja dostają liczby zapisów z funkcji zapisy_publiczne (bez danych osób).

-- 1. Liczby zapisów dla stron bez logowania: klucz zajęć, status, liczba osób – bez numerów i nazwisk.
create or replace function public.zapisy_publiczne(p_klucze text[] default null)
returns table (class_key text, status text, liczba integer)
language sql
stable
security definer
set search_path = ''
as $$
  select z.class_key, coalesce(z.status, 'zapisany') as status, count(*)::int as liczba
  from public.zapisy_zajec z
  where z.class_key is not null
    and (
      case
        when p_klucze is not null then z.class_key = any (p_klucze)
        -- bez listy kluczy: zajęcia od wczoraj do 90 dni naprzód (klucze nieznanego formatu – zawsze)
        else coalesce(public.zapisy_data_klucza(z.class_key, current_date)
                        between current_date - 1 and current_date + 90, true)
      end
    )
  group by z.class_key, coalesce(z.status, 'zapisany');
$$;

revoke all on function public.zapisy_publiczne(text[]) from public;
grant execute on function public.zapisy_publiczne(text[]) to anon, authenticated;

-- 2. RLS: zalogowani – wszystko (jak dotąd), gość – nic.
do $$
declare
  t text;
begin
  foreach t in array array['klienci', 'transakcje', 'zapisy_zajec', 'autopay_transakcje'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_zalogowani_tymczasowo', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (true) with check (true)',
      t || '_zalogowani_tymczasowo', t);
    -- dodatkowo odbieramy gościom uprawnienia do tabeli (druga warstwa – na wypadek wyłączenia RLS)
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end $$;
