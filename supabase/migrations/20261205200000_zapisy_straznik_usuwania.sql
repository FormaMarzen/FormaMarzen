-- Ochrona przed starą wersją aplikacji (04.12.2026: telefon klubowiczki z nieodświeżoną aplikacją „odwołał” Tabatę –
-- zapis odwołania w grafiku został słusznie odrzucony, ale stara wersja i tak wypisała wszystkich uczestników).
-- Strażnik przy usuwaniu zapisu (zapisy_zajec): cudzy zapis z listy głównej może usunąć tylko
--   administrator, trener, funkcja serwera (automaty, umowy, odwołania – działają jako właściciel bazy)
--   albo ktokolwiek, gdy zajęcia są już oficjalnie odwołane/usunięte w grafiku (nadpisania_zajec).
-- Zawsze wolno: wypisać samego siebie i usunąć cudze krzesełko (lista rezerwowa – zwalnianie po czasie gotowości).
-- Zablokowany wiersz jest po cichu pomijany (stara aplikacja nie dostaje błędu), a próba zalogowanej osoby trafia
-- do booking_logs (STALE_CLIENT_DELETE_BLOCKED).
-- Cofnięcie: supabase/rollback/20261205200000_zapisy_straznik_usuwania.sql

-- Czy zalogowana osoba może usunąć ten zapis (tylko sprawdza, niczego nie zmienia)
create or replace function public.zapisy_usuniecie_dozwolone(p_class_key text, p_klient_id bigint, p_status text)
returns boolean
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_id text;
  v_data text;
  v_d date;
  v_klucze text[];
begin
  if public.is_admin() then
    return true;
  end if;
  if v_email <> '' and exists (select 1 from public.trenerzy t where lower(trim(coalesce(t.email, ''))) = v_email) then
    return true;
  end if;
  if p_klient_id is not null and v_email <> ''
     and exists (select 1 from public.klienci k where k.id = p_klient_id and lower(trim(coalesce(k."E-mail", ''))) = v_email) then
    return true;
  end if;
  if coalesce(p_status, '') <> 'zapisany' then
    return true;
  end if;

  -- zajęcia oficjalnie odwołane albo usunięte (każdy wariant klucza daty)
  v_id := substring(coalesce(p_class_key, '') from '^(.*)_[^_]+$');
  v_data := substring(coalesce(p_class_key, '') from '_([^_]+)$');
  v_klucze := array[p_class_key];
  if v_id is not null and v_data is not null then
    v_d := public.karnet_data_zajec(p_class_key, (now() at time zone 'Europe/Warsaw')::date);
    if v_d is not null then
      v_klucze := v_klucze || array[v_id || '_' || to_char(v_d, 'DD/MM'),
                                    v_id || '_' || extract(day from v_d)::integer || '/' || extract(month from v_d)::integer,
                                    v_id || '_' || to_char(v_d, 'YYYY-MM-DD')];
    end if;
  end if;
  if exists (select 1 from public.nadpisania_zajec n
              where n.class_key = any (v_klucze) and (coalesce(n.is_odwolane, false) or coalesce(n.is_usuniete, false))) then
    return true;
  end if;
  return false;
end;
$$;
revoke all on function public.zapisy_usuniecie_dozwolone(text, bigint, text) from public;
grant execute on function public.zapisy_usuniecie_dozwolone(text, bigint, text) to anon, authenticated;

-- Strażnik: działa tylko dla zapytań prosto z aplikacji (rola anon/authenticated);
-- funkcje serwera (security definer) usuwają jako właściciel bazy i strażnik ich nie zatrzymuje.
create or replace function public.zapisy_straznik_usuwania()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return old;
  end if;
  if public.zapisy_usuniecie_dozwolone(old.class_key, old.klient_id, old.status) then
    return old;
  end if;
  begin
    insert into public.booking_logs (action_type, status, reason, rule_applied, payload)
    values ('STALE_CLIENT_DELETE_BLOCKED', 'BLOCKED',
            'Zablokowano usunięcie cudzego zapisu (klubowicz ID:' || coalesce(old.klient_id::text, '?') || ', ' || coalesce(old.class_key, '?')
            || ') – zajęcia nie są odwołane. Najpewniej stara wersja aplikacji.',
            'zapisy_straznik_usuwania',
            jsonb_build_object('class_key', old.class_key, 'klient_id', old.klient_id, 'kto', nullif(auth.jwt() ->> 'email', '')));
  exception when others then
    null; -- bez wpisu (np. gość) – i tak blokujemy
  end;
  return null;
end;
$$;
revoke all on function public.zapisy_straznik_usuwania() from public, anon, authenticated;

drop trigger if exists zapisy_straznik_usuwania_trg on public.zapisy_zajec;
create trigger zapisy_straznik_usuwania_trg
  before delete on public.zapisy_zajec
  for each row execute function public.zapisy_straznik_usuwania();
