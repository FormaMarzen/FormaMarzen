-- HYROX: zapamiętany okres na kartach regeneracji (Dziś / Średnia tygodnia / Średnia 30 dni)
--   widok_admin    – wybór administratora dla danego zawodnika,
--   widok_zawodnik – wybór samego zawodnika w jego oknie (niezależny od wyboru administratora).
-- Zmiana przez funkcję hyrox_ustaw_widok (zawodnik nie ma prawa zmieniać innych pól swojego wpisu,
-- np. dostępu czy harmonogramu).
-- Cofnięcie: supabase/rollback/20261202240000_hyrox_widok.sql

alter table public.hyrox_zawodnicy add column if not exists widok_admin text not null default 'dzis';
alter table public.hyrox_zawodnicy add column if not exists widok_zawodnik text not null default 'dzis';
alter table public.hyrox_zawodnicy drop constraint if exists hyrox_zawodnicy_widok_check;
alter table public.hyrox_zawodnicy add constraint hyrox_zawodnicy_widok_check
  check (widok_admin in ('dzis', 'tydzien', 'miesiac') and widok_zawodnik in ('dzis', 'tydzien', 'miesiac'));

create or replace function public.hyrox_ustaw_widok(p_klient_id bigint, p_rola text, p_widok text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_widok not in ('dzis', 'tydzien', 'miesiac') then
    return false;
  end if;
  if p_rola = 'admin' and public.is_admin() then
    update public.hyrox_zawodnicy set widok_admin = p_widok where klient_id = p_klient_id;
    return found;
  elsif p_rola = 'zawodnik' and public.czy_moj_hyrox(p_klient_id) then
    update public.hyrox_zawodnicy set widok_zawodnik = p_widok where klient_id = p_klient_id;
    return found;
  end if;
  return false;
end;
$$;
revoke all on function public.hyrox_ustaw_widok(bigint, text, text) from public, anon;
grant execute on function public.hyrox_ustaw_widok(bigint, text, text) to authenticated;
