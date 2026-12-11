-- Konto rodzinne – część 2 (11.12.2026): przełączanie na konto innej osoby.
-- Decyzje właściciela (11.12.2026):
--  * osoba z dostępem przełącza się na konto drugiej osoby tak, jakby była na nie zalogowana (prawdziwa sesja logowania
--    właściciela konta, tworzona przez funkcję Supabase „konto-rodzinne-przelacz” – ona jedna ma klucz serwera);
--  * na górze pasek „Jesteś na koncie …” i przycisk „Wróć na swoje konto”;
--  * po przełączeniu zablokowane: hasło, e-mail, ustawienia konta rodzinnego, usunięcie konta; bez powiadomień push
--    na urządzeniu osoby zarządzającej (powiadomienia zostają u właściciela konta);
--  * wycofanie dostępu działa od razu: sesja przełączenia jest kasowana, a strażnik żądań (pgrst.db_pre_request)
--    odrzuca każde kolejne żądanie z tej sesji, zanim token wygaśnie;
--  * każde przełączenie i powrót trafia do rejestru (części 1).
-- Uwaga: strażnik działa dla żądań do bazy (REST/RPC). Logowanie (hasło, e-mail) obsługuje Supabase Auth – tam sesja
-- przestaje działać po jej skasowaniu; zmiana hasła po przełączeniu jest zablokowana w aplikacji.

create table if not exists public.konta_rodzinne_sesje (
  session_id uuid primary key,                  -- id sesji logowania (auth.sessions.id) utworzonej przy przełączeniu
  powiazanie_id bigint not null,
  wlasciciel_id bigint,
  zarzadzajacy_id bigint,
  sesja_zarzadzajacego uuid,                    -- sesja, z której przełączono (informacyjnie)
  utworzono_at timestamptz not null default now(),
  zakonczono_at timestamptz,
  powod text
);
create index if not exists konta_rodzinne_sesje_powiazanie on public.konta_rodzinne_sesje (powiazanie_id) where zakonczono_at is null;
alter table public.konta_rodzinne_sesje enable row level security;
revoke all on table public.konta_rodzinne_sesje from public, anon, authenticated;

-- id sesji logowania z tokenu bieżącego żądania (albo null)
create or replace function public.konto_rodzinne_id_sesji()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v text;
begin
  v := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id';
  if v is null or v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  return v::uuid;
end;
$$;
revoke all on function public.konto_rodzinne_id_sesji() from public, anon, authenticated;

-- strażnik każdego żądania do bazy: sesja przełączenia zakończona → odmowa; aktywna → bez zmian w koncie rodzinnym
create or replace function public.konto_rodzinne_straznik()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_sid uuid;
  v_stan text;
begin
  begin
    v_sid := public.konto_rodzinne_id_sesji();
    if v_sid is null then
      return;
    end if;
    select case when s.zakonczono_at is null then 'aktywna' else 'zakonczona' end into v_stan
      from public.konta_rodzinne_sesje s where s.session_id = v_sid;
  exception when others then
    return;  -- strażnik nigdy nie może zablokować aplikacji z powodu własnego błędu
  end;
  if v_stan = 'zakonczona' then
    raise exception 'Dostęp do konta rodzinnego został zakończony. Wróć na swoje konto.'
      using errcode = 'PT401', hint = 'konto_rodzinne_zakonczone';
  end if;
  if v_stan = 'aktywna'
     and coalesce(current_setting('request.path', true), '') ~ '/rpc/konto_rodzinne_(szukaj|popros|odpowiedz|zakoncz)$' then
    raise exception 'Po przełączeniu na cudze konto nie można zmieniać ustawień konta rodzinnego.'
      using errcode = 'PT403', hint = 'konto_rodzinne_przelaczony';
  end if;
end;
$$;
-- strażnik wywołuje każda rola API (anon, authenticated, service_role) – musi mieć prawo wykonania
grant execute on function public.konto_rodzinne_straznik() to public;

-- zakończenie wszystkich otwartych sesji przełączenia powiązania + skasowanie sesji logowania
create or replace function public.konto_rodzinne_zakoncz_sesje(p_powiazanie_id bigint, p_powod text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  with z as (
    update public.konta_rodzinne_sesje set zakonczono_at = now(), powod = p_powod
     where powiazanie_id = p_powiazanie_id and zakonczono_at is null
    returning session_id
  )
  select coalesce(array_agg(session_id), '{}') into v_ids from z;
  if cardinality(v_ids) > 0 then
    begin
      delete from auth.sessions where id = any (v_ids);
    exception when others then
      null;  -- bez uprawnień do auth.sessions: strażnik żądań i tak odrzuca te sesje
    end;
  end if;
  return cardinality(v_ids);
end;
$$;
revoke all on function public.konto_rodzinne_zakoncz_sesje(bigint, text) from public, anon, authenticated;

-- koniec powiązania (wycofanie, rezygnacja, usunięcie przez administratora, usunięcie konta) kończy sesje przełączenia
create or replace function public.konta_rodzinne_po_zmianie()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform public.konto_rodzinne_zakoncz_sesje(old.id, 'usuniete_konto');
    return old;
  end if;
  if old.status = 'aktywne' and new.status <> 'aktywne' then
    perform public.konto_rodzinne_zakoncz_sesje(new.id, new.status);
  end if;
  return new;
end;
$$;
revoke all on function public.konta_rodzinne_po_zmianie() from public, anon, authenticated;
drop trigger if exists konta_rodzinne_po_zmianie on public.konta_rodzinne;
create trigger konta_rodzinne_po_zmianie
  after update of status or delete on public.konta_rodzinne
  for each row execute function public.konta_rodzinne_po_zmianie();

-- przełączenie, krok 1 (tylko funkcja Supabase z kluczem serwera): czy ta osoba może teraz przełączyć się na to konto
create or replace function public.konto_rodzinne_przelacz_start(p_id bigint, p_email text, p_sesja text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  r public.konta_rodzinne;
  v_email_wlasciciela text;
begin
  if v_email = '' then
    return jsonb_build_object('ok', false, 'powod', 'Nie rozpoznano Twojego konta.');
  end if;
  if p_sesja is not null and exists (select 1 from public.konta_rodzinne_sesje s where s.session_id::text = p_sesja) then
    return jsonb_build_object('ok', false, 'powod', 'Najpierw wróć na swoje konto.');
  end if;
  perform public.konto_rodzinne_wygas();
  select * into r from public.konta_rodzinne k
   where k.id = p_id and k.status = 'aktywne'
     and k.zarzadzajacy_id in (select x.id from public.klienci x where lower(trim(coalesce(x."E-mail", ''))) = v_email);
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie masz dostępu do tego konta (mógł zostać wycofany).');
  end if;
  if public.konto_rodzinne_sluzbowe(r.wlasciciel_id) then
    return jsonb_build_object('ok', false, 'powod', 'Nie można przełączyć się na konto administratora ani trenera.');
  end if;
  select lower(trim(coalesce(k."E-mail", ''))) into v_email_wlasciciela from public.klienci k where k.id = r.wlasciciel_id;
  if coalesce(v_email_wlasciciela, '') = ''
     or not exists (select 1 from auth.users u where lower(u.email) = v_email_wlasciciela and u.deleted_at is null) then
    return jsonb_build_object('ok', false, 'powod', 'Ta osoba nie ma konta logowania w aplikacji.');
  end if;
  return jsonb_build_object('ok', true, 'email', v_email_wlasciciela, 'wlasciciel_id', r.wlasciciel_id,
    'nazwa', public.konto_rodzinne_nazwa(r.wlasciciel_id));
end;
$$;
revoke all on function public.konto_rodzinne_przelacz_start(bigint, text, text) from public, anon, authenticated;
grant execute on function public.konto_rodzinne_przelacz_start(bigint, text, text) to service_role;

-- przełączenie, krok 2 (tylko funkcja Supabase): zapis nowej sesji i wpis do rejestru
create or replace function public.konto_rodzinne_przelacz_zapisz(p_id bigint, p_email text, p_sesja uuid, p_sesja_zarzadzajacego text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  r public.konta_rodzinne;
begin
  select * into r from public.konta_rodzinne k
   where k.id = p_id and k.status = 'aktywne'
     and k.zarzadzajacy_id in (select x.id from public.klienci x where lower(trim(coalesce(x."E-mail", ''))) = v_email)
   for update;
  if not found or p_sesja is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie masz dostępu do tego konta (mógł zostać wycofany).');
  end if;
  insert into public.konta_rodzinne_sesje (session_id, powiazanie_id, wlasciciel_id, zarzadzajacy_id, sesja_zarzadzajacego)
  values (p_sesja, r.id, r.wlasciciel_id, r.zarzadzajacy_id,
          case when p_sesja_zarzadzajacego ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               then p_sesja_zarzadzajacego::uuid end);
  perform public.konto_rodzinne_zapisz_rejestr(r, r.zarzadzajacy_id, public.konto_rodzinne_nazwa(r.zarzadzajacy_id), 'przelaczenie',
    public.konto_rodzinne_nazwa(r.zarzadzajacy_id) || ' przełączył(a) się na konto ' || public.konto_rodzinne_nazwa(r.wlasciciel_id) || '.');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.konto_rodzinne_przelacz_zapisz(bigint, text, uuid, text) from public, anon, authenticated;
grant execute on function public.konto_rodzinne_przelacz_zapisz(bigint, text, uuid, text) to service_role;

-- czy bieżąca sesja to przełączenie na cudze konto (pasek „Jesteś na koncie …”)
create or replace function public.konto_rodzinne_sesja()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.konta_rodzinne_sesje;
begin
  select * into s from public.konta_rodzinne_sesje x where x.session_id = public.konto_rodzinne_id_sesji();
  if not found then
    return jsonb_build_object('ok', true, 'przelaczony', false);
  end if;
  return jsonb_build_object(
    'ok', true,
    'przelaczony', true,
    'aktywna', s.zakonczono_at is null,
    'powiazanie_id', s.powiazanie_id,
    'utworzono_at', s.utworzono_at,
    'wlasciciel', (select jsonb_strip_nulls(jsonb_build_object('id', k.id, 'imie', k."Imię", 'nazwisko', k."Nazwisko"))
                     from public.klienci k where k.id = s.wlasciciel_id),
    'zarzadzajacy', (select jsonb_strip_nulls(jsonb_build_object('id', k.id, 'imie', k."Imię", 'nazwisko', k."Nazwisko"))
                       from public.klienci k where k.id = s.zarzadzajacy_id));
end;
$$;
revoke all on function public.konto_rodzinne_sesja() from public, anon, authenticated;
grant execute on function public.konto_rodzinne_sesja() to authenticated;

-- „Wróć na swoje konto”: koniec sesji przełączenia (wpis do rejestru, sesja logowania skasowana)
create or replace function public.konto_rodzinne_powrot()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.konta_rodzinne_sesje;
  r public.konta_rodzinne;
begin
  update public.konta_rodzinne_sesje set zakonczono_at = now(), powod = 'powrot'
   where session_id = public.konto_rodzinne_id_sesji() and zakonczono_at is null
  returning * into s;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'To nie jest przełączenie na cudze konto.');
  end if;
  select * into r from public.konta_rodzinne k where k.id = s.powiazanie_id;
  if found then
    perform public.konto_rodzinne_zapisz_rejestr(r, s.zarzadzajacy_id, public.konto_rodzinne_nazwa(s.zarzadzajacy_id), 'powrot',
      public.konto_rodzinne_nazwa(s.zarzadzajacy_id) || ' wrócił(a) z konta ' || public.konto_rodzinne_nazwa(s.wlasciciel_id) || ' na swoje konto.');
  end if;
  begin
    delete from auth.sessions where id = s.session_id;
  exception when others then
    null;
  end;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.konto_rodzinne_powrot() from public, anon, authenticated;
grant execute on function public.konto_rodzinne_powrot() to authenticated;

-- strażnik dla wszystkich żądań do bazy
alter role authenticator set pgrst.db_pre_request = 'public.konto_rodzinne_straznik';
notify pgrst, 'reload config';
