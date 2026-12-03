-- HYROX: połączenie z Fitatu (dziennik posiłków: kcal, białko, węglowodany, tłuszcz).
--   hyrox_fitatu – zaszyfrowana „przepustka” (tokeny) zawodnika, bez hasła.
--                  RLS bez żadnych zasad = dostęp WYŁĄCZNIE dla serwera (klucz serwera).
--   hyrox_fitatu_status(klient) – stan połączenia dla administratora i samego zawodnika (bez tokenów).
-- Dane trafiają do istniejącej tabeli hyrox_dane_dzienne (pola fitatu_* w kolumnie dane).
-- Cofnięcie: drop function public.hyrox_fitatu_status(bigint); drop table public.hyrox_fitatu;

create table if not exists public.hyrox_fitatu (
  klient_id bigint primary key,
  fitatu_email text not null,
  tokeny text not null,                 -- zaszyfrowane AES-256-GCM po stronie serwera
  polaczono_at timestamptz not null default now(),
  ostatnie_pobranie_at timestamptz,
  ostatnia_proba_at timestamptz,
  ostatni_blad text
);
alter table public.hyrox_fitatu enable row level security;

create or replace function public.hyrox_fitatu_status(p_klient_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  f record;
begin
  if not (public.is_admin() or public.czy_moj_hyrox(p_klient_id)) then
    return null;
  end if;
  select * into f from public.hyrox_fitatu where klient_id = p_klient_id;
  if not found then
    return jsonb_build_object('polaczono', false);
  end if;
  return jsonb_build_object(
    'polaczono', true,
    'fitatu_email', f.fitatu_email,
    'polaczono_at', f.polaczono_at,
    'ostatnie_pobranie_at', f.ostatnie_pobranie_at,
    'ostatnia_proba_at', f.ostatnia_proba_at,
    'ostatni_blad', f.ostatni_blad
  );
end;
$$;
revoke all on function public.hyrox_fitatu_status(bigint) from public, anon;
grant execute on function public.hyrox_fitatu_status(bigint) to authenticated;
