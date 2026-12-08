-- Cofnięcie: 20261214090000_medicover_zasady.sql
-- Usuwa strażnika Medicovera, automat usuwania i harmonogram; przywraca zakup/przedłużenie z portfela
-- w wersji z 20261209100000_karnet_autopay.sql. Karnety już zapisane w profilach zostają bez zmian.

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('medicover') where exists (select 1 from cron.job where jobname = 'medicover');
  end if;
end $$;

drop trigger if exists klienci_medicover_zasady_trg on public.klienci;
drop function if exists public.klienci_medicover_zasady();
drop function if exists public.medicover_usun(boolean, timestamptz);
drop function if exists public.medicover_do_usuniecia(timestamptz);
drop function if exists public.zapisy_wypisz_przyszle(bigint, timestamptz);
drop function if exists public.medicover_karnet(jsonb);
drop function if exists public.medicover_teraz();

-- zakup z portfela (etap 3e) – bez zmian w działaniu: swój profil, całość z portfela
create or replace function public.karnet_kup_portfelem(
  p_nazwa text, p_cena numeric, p_karnet jsonb, p_profil jsonb default '{}'::jsonb, p_kod_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_id bigint;
begin
  if auth.uid() is null or v_email = '' then
    return jsonb_build_object('ok', false, 'powod', 'brak logowania');
  end if;
  if coalesce(trim(p_nazwa), '') = '' or jsonb_typeof(p_karnet) is distinct from 'object' or coalesce(p_cena, -1) < 0 then
    return jsonb_build_object('ok', false, 'powod', 'brak danych');
  end if;
  select min(x.id) into v_id from public.klienci x where lower(trim(x."E-mail")) = v_email;
  if v_id is null then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;
  return public.karnet_kup_rdzen(v_id, p_nazwa, p_cena, p_karnet, p_profil, p_kod_id, 0, null, false);
end;
$$;
revoke all on function public.karnet_kup_portfelem(text, numeric, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.karnet_kup_portfelem(text, numeric, jsonb, jsonb, uuid) to authenticated;

-- przedłużenie / rata z portfela (etap 3e2) – bez zmian w działaniu
create or replace function public.karnet_przedluz_portfelem(
  p_karnet_id text, p_cena numeric, p_karnet jsonb default '{}'::jsonb, p_profil jsonb default '{}'::jsonb,
  p_kod_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_id bigint;
begin
  if auth.uid() is null or v_email = '' then
    return jsonb_build_object('ok', false, 'powod', 'brak logowania');
  end if;
  if coalesce(trim(p_karnet_id), '') = '' or coalesce(p_cena, -1) < 0
     or jsonb_typeof(coalesce(p_karnet, '{}'::jsonb)) <> 'object' then
    return jsonb_build_object('ok', false, 'powod', 'brak danych');
  end if;
  select min(x.id) into v_id from public.klienci x where lower(trim(x."E-mail")) = v_email;
  if v_id is null then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;
  return public.karnet_przedluz_rdzen(v_id, p_karnet_id, p_cena, coalesce(p_karnet, '{}'::jsonb), p_profil, p_kod_id,
                                      0, null, false);
end;
$$;
revoke all on function public.karnet_przedluz_portfelem(text, numeric, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.karnet_przedluz_portfelem(text, numeric, jsonb, jsonb, uuid) to authenticated;
