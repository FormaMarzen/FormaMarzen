-- HYROX: łącznik dla trenera AI (Claude – „custom connector”, protokół MCP)
--   hyrox_lacznik – tajny klucz zawodnika do łącznika; zapisujemy WYŁĄCZNIE odcisk SHA-256 klucza
--                   (samego klucza nie da się odczytać z bazy). Tabela tylko dla serwera (RLS bez zasad).
--   hyrox_lacznik_status(klient) – czy łącznik jest włączony, kiedy utworzony i ostatnio użyty
--                   (administrator albo sam zawodnik; bez klucza).
-- Cofnięcie: supabase/rollback/20261203090000_hyrox_lacznik.sql

create table if not exists public.hyrox_lacznik (
  klient_id bigint primary key,
  klucz_hash text not null unique,
  utworzono_at timestamptz not null default now(),
  ostatnie_uzycie_at timestamptz
);
alter table public.hyrox_lacznik enable row level security;

create or replace function public.hyrox_lacznik_status(p_klient_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l record;
begin
  if not (public.is_admin() or public.czy_moj_hyrox(p_klient_id)) then
    return null;
  end if;
  select * into l from public.hyrox_lacznik where klient_id = p_klient_id;
  if not found then
    return jsonb_build_object('aktywny', false);
  end if;
  return jsonb_build_object('aktywny', true, 'utworzono_at', l.utworzono_at, 'ostatnie_uzycie_at', l.ostatnie_uzycie_at);
end;
$$;
revoke all on function public.hyrox_lacznik_status(bigint) from public, anon;
grant execute on function public.hyrox_lacznik_status(bigint) to authenticated;
