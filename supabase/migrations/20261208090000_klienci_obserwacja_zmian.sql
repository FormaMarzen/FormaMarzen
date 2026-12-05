-- Ochrona danych klientów, etap 3a (05.12.2026): OBSERWACJA – baza zapisuje w dzienniku, kiedy telefon
-- klubowicza albo trenera sam zmienia w profilu karnet, portfel, rabat, blokadę albo ciągłość.
-- Niczego nie blokuje ani nie zmienia (jak tryb „obserwacja” automatów). Dziennik pokaże, które czynności
-- w aplikacji trzeba przenieść do funkcji w bazie, zanim zmiany z telefonu zostaną zablokowane (etap 3, ostatni krok).
-- Nie trafiają do dziennika: administrator, serwer (klucz serwera), funkcje w bazie (security definer: automaty,
-- portfel_zmien_admin, bufor karnetów) i zmiany innych pól (np. ostatnia wizyta, zdjęcie, powiadomienia).

-- 1. Dziennik (czyta tylko administrator)
create table if not exists public.klienci_zmiany_obserwacja (
  id bigint generated always as identity primary key,
  kiedy timestamptz not null default now(),
  klient_id bigint,
  operacja text not null,
  rola text not null,
  kto text,
  wlasny_profil boolean,
  kolumny text[] not null,
  przed jsonb,
  po jsonb
);
create index if not exists klienci_zmiany_obserwacja_kiedy_idx on public.klienci_zmiany_obserwacja (kiedy desc);
alter table public.klienci_zmiany_obserwacja enable row level security;
revoke all on table public.klienci_zmiany_obserwacja from public, anon, authenticated;
grant select on table public.klienci_zmiany_obserwacja to authenticated;
drop policy if exists klienci_zmiany_obserwacja_odczyt on public.klienci_zmiany_obserwacja;
create policy klienci_zmiany_obserwacja_odczyt on public.klienci_zmiany_obserwacja for select to authenticated
  using ((select public.is_admin()));

-- 2. Zapis do dziennika – tylko z wyzwalacza (pg_trigger_depth() > 0), nie da się go wywołać bezpośrednio
create or replace function public.klienci_obserwacja_zapisz(
  p_klient_id bigint, p_operacja text, p_email_wiersza text, p_kolumny text[], p_przed jsonb, p_po jsonb)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_kto text := nullif(lower(trim(coalesce(auth.jwt() ->> 'email', ''))), '');
begin
  if pg_trigger_depth() < 1 then
    return;
  end if;
  insert into public.klienci_zmiany_obserwacja (klient_id, operacja, rola, kto, wlasny_profil, kolumny, przed, po)
  values (p_klient_id, p_operacja,
          case when public.is_trener() then 'trener' else 'klubowicz' end,
          v_kto,
          v_kto is not null and v_kto = lower(trim(coalesce(p_email_wiersza, ''))),
          p_kolumny, p_przed, p_po);
end;
$$;
revoke all on function public.klienci_obserwacja_zapisz(bigint, text, text, text[], jsonb, jsonb) from public, anon;
grant execute on function public.klienci_obserwacja_zapisz(bigint, text, text, text[], jsonb, jsonb) to authenticated;

-- 3. Wyzwalacz (security invoker: current_user to rola wywołującego; wewnątrz funkcji security definer
--    to właściciel funkcji, więc zmiany robione przez funkcje w bazie nie trafiają do dziennika)
create or replace function public.klienci_obserwacja_trg()
returns trigger
language plpgsql
set search_path to ''
as $$
declare
  pola constant text[] := array[
    'karnetyKlubowicza', 'karnetyklubowicza', 'Portfel', 'portfel', 'portfel_bonus', 'walletHistory walletHistory',
    'rabat', 'discount', 'systemDiscountOffset', 'system_discount_offset', 'urodziny_rabat_rok',
    'camp_discount_type', 'camp_discount_amount', 'camp_discount_unit', 'camp_discount_expiration',
    'blokadaDo', 'powodBlokady', 'hasLostContinuity', 'has_lost_continuity', 'cyklCiaglosci', 'cyklciaglosci',
    'historiazawieszenglobalna', 'historiaZawieszenGlobalna', 'umowa_oplacona_do', 'Cena', 'Wygasa',
    'ambassador_claimed_tier_id', 'referred_by', 'referral_code', 'dostepy_dodatkowe', 'E-mail'];
  n jsonb;
  o jsonb;
  p text;
  zmienione text[] := '{}';
  przed jsonb := '{}'::jsonb;
  po jsonb := '{}'::jsonb;
  ma_tresc boolean;
begin
  begin
    if current_user::text <> 'authenticated' or public.is_admin() then
      return null;
    end if;
    n := to_jsonb(new);
    o := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
    foreach p in array pola loop
      if not (n ? p) then
        continue;
      end if;
      if tg_op = 'UPDATE' then
        if (o -> p) is distinct from (n -> p) then
          zmienione := zmienione || p;
          przed := przed || jsonb_build_object(p, o -> p);
          po := po || jsonb_build_object(p, n -> p);
        end if;
      elsif p not in ('E-mail', 'referral_code', 'cyklCiaglosci', 'cyklciaglosci') then
        -- nowy profil: tylko pola z treścią (bez pustych wartości domyślnych)
        ma_tresc := case jsonb_typeof(n -> p)
                      when 'array' then jsonb_array_length(n -> p) > 0
                      when 'object' then (n -> p) <> '{}'::jsonb
                      when 'number' then (n ->> p)::numeric <> 0
                      when 'boolean' then (n ->> p)::boolean
                      when 'string' then trim(n ->> p) not in ('', '0', '0 zł', '0,00 zł', '0.00 PLN', '[]', '{}')
                      else false
                    end;
        if ma_tresc then
          zmienione := zmienione || p;
          po := po || jsonb_build_object(p, n -> p);
        end if;
      end if;
    end loop;
    if cardinality(zmienione) > 0 then
      perform public.klienci_obserwacja_zapisz(new.id, lower(tg_op), new."E-mail", zmienione,
        case when tg_op = 'UPDATE' then przed end, po);
    end if;
  exception when others then
    raise warning 'klienci_obserwacja_trg: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists klienci_obserwacja_trg on public.klienci;
create trigger klienci_obserwacja_trg
  after insert or update on public.klienci
  for each row execute function public.klienci_obserwacja_trg();
