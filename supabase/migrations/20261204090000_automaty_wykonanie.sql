-- Grupa „klienci”, krok B: automaty grafiku wykonywane przez bazę i serwer (zamiast przeglądarek klubowiczów).
-- Dotąd przeglądarka KAŻDEJ osoby, która otworzyła grafik, zmieniała dane INNYCH klubowiczów:
--   zwalniała krzesełka (lista rezerwowa) i zwracała im wejścia, przenosiła z rezerwy na listę główną,
--   odwoływała zajęcia i zwracała wejścia wszystkim uczestnikom.
-- Teraz każdą z tych czynności wykonuje jedna funkcja w bazie, która sama sprawdza warunki (godzina zajęć,
-- czas gotowości krzesełka, wolne miejsca, minimum osób, ręczne przywrócenie) i robi wszystko naraz albo nic
-- (bez podwójnych zwrotów przy jednoczesnych wywołaniach).
--   automat_zwolnij_krzeselko – zwolnienie krzesełka po upływie czasu gotowości (+1 wejście, historia, dziennik),
--   automat_awansuj           – przeniesienie z listy rezerwowej na listę główną,
--   automat_odwolaj           – odwołanie zajęć przy zbyt małej liczbie osób (zwrot wejść wszystkim, wypisanie),
--   automat_po_wypisie        – wywoływana przez stronę po wypisaniu się kogoś: odwołanie albo awans z rezerwy.
-- Funkcje zwracają treść powiadomień push, które wysyła serwer (co 5 minut) albo strona (po wypisaniu).
-- Przełącznik automaty_ustawienia.tryb:
--   'obserwacja' (start) – wszystko jak dotąd: automaty działają w przeglądarkach, serwer tylko zapisuje decyzje;
--   'wykonanie'          – automaty wykonuje serwer (co 5 minut) i baza (po wypisaniu), przeglądarki ich nie uruchamiają.
-- Przełączenie i powrót – jednym poleceniem w bazie, bez wdrażania aplikacji.
-- Cofnięcie: supabase/rollback/20261204090000_automaty_wykonanie.sql

-- 1. Przełącznik trybu
create table if not exists public.automaty_ustawienia (
  id integer primary key default 1 check (id = 1),
  tryb text not null default 'obserwacja' check (tryb in ('obserwacja', 'wykonanie')),
  zmieniono timestamptz not null default now()
);
insert into public.automaty_ustawienia (id, tryb) values (1, 'obserwacja') on conflict (id) do nothing;
alter table public.automaty_ustawienia enable row level security;
drop policy if exists "automaty_ustawienia: odczyt admin" on public.automaty_ustawienia;
create policy "automaty_ustawienia: odczyt admin" on public.automaty_ustawienia
  for select to authenticated using (public.is_admin());

create or replace function public.automaty_tryb()
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce((select u.tryb from public.automaty_ustawienia u where u.id = 1), 'obserwacja');
$$;
revoke all on function public.automaty_tryb() from public;
grant execute on function public.automaty_tryb() to anon, authenticated;

-- 2. Funkcje pomocnicze (tylko do użytku wewnątrz bazy)

-- Karnet „na ilość wejść” – jak isQuantityPass w aplikacji (umowa i karnety czasowe – nie).
create or replace function public.automat_karnet_ilosciowy(k jsonb)
returns boolean
language plpgsql
immutable
set search_path to ''
as $$
declare
  n text;
  t text;
  ilosc_w_typie boolean;
begin
  if k is null or jsonb_typeof(k) <> 'object' then
    return false;
  end if;
  n := lower(coalesce(nullif(k ->> 'nazwa', ''), nullif(k ->> 'pass', ''), ''));
  t := lower(coalesce(nullif(k ->> 'typKarnetu', ''), nullif(k ->> 'typ_karnetu', ''), ''));
  ilosc_w_typie := t = 'na ilość treningów' or t like '%ilość%' or t like '%trening%';
  -- umowa
  if coalesce(k -> 'isContract12M' = 'true'::jsonb, false) or t like '%umowa%' or n like '%umowa%' then
    return false;
  end if;
  -- karnet czasowy
  if t = 'na czas' or t like '%czas%' then
    return false;
  end if;
  if (n like '%open%' or n like '%miesiąc%' or n like '%miesiac%' or n like '%rok%' or n like '%czasowy%')
     and not ilosc_w_typie then
    return false;
  end if;
  return ilosc_w_typie or coalesce(jsonb_typeof(k -> 'pozostaloWejsc'), 'null') <> 'null';
end;
$$;
revoke all on function public.automat_karnet_ilosciowy(jsonb) from public, anon, authenticated;

-- Zwrot 1 wejścia na pierwszy karnet ilościowy klubowicza (jak w aplikacji: +1 i koniec okresu „0 wejść”).
create or replace function public.automat_zwroc_wejscie(p_klient_id bigint)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v jsonb;
  k jsonb;
  i integer;
  n integer;
begin
  select kl."karnetyKlubowicza" into v from public.klienci kl where kl.id = p_klient_id for update;
  if not found or v is null then
    return false;
  end if;
  if jsonb_typeof(v) = 'string' then
    begin
      v := (v #>> '{}')::jsonb;
    exception when others then
      return false;
    end;
  end if;
  if v is null or jsonb_typeof(v) <> 'array' then
    return false;
  end if;
  for i in 0 .. jsonb_array_length(v) - 1 loop
    k := v -> i;
    if public.automat_karnet_ilosciowy(k) and coalesce(jsonb_typeof(k -> 'pozostaloWejsc'), 'null') <> 'null' then
      n := coalesce(substring(trim(k ->> 'pozostaloWejsc') from '^[+-]?[0-9]{1,9}')::integer, 0) + 1;
      v := jsonb_set(v, array[i::text], k || jsonb_build_object('pozostaloWejsc', n, 'zeroEntriesGraceUntil', null));
      update public.klienci set "karnetyKlubowicza" = v where id = p_klient_id;
      return true;
    end if;
  end loop;
  return false;
end;
$$;
revoke all on function public.automat_zwroc_wejscie(bigint) from public, anon, authenticated;

-- Czas trwania zajęć – jak calculateDuration w aplikacji
create or replace function public.automat_czas_trwania(p_start text, p_end text)
returns text
language plpgsql
immutable
set search_path to ''
as $$
declare
  m integer;
begin
  if coalesce(p_start, '') = '' or coalesce(p_end, '') = '' then
    return '60 min';
  end if;
  begin
    m := (split_part(p_end, ':', 1)::integer * 60 + split_part(p_end, ':', 2)::integer)
       - (split_part(p_start, ':', 1)::integer * 60 + split_part(p_start, ':', 2)::integer);
  exception when others then
    return '60 min';
  end;
  return case when m > 0 then m || ' min' else '60 min' end;
end;
$$;
revoke all on function public.automat_czas_trwania(text, text) from public, anon, authenticated;

-- Opis terminu do historii klubowicza – jak w aplikacji:
--   styl 1 (automaty w tle): „Czwartek, 03/12.2026”, styl 2 (po wypisaniu): „Czwartek, 03.12.2026”
create or replace function public.automat_opis_dnia(p_data date, p_styl integer)
returns text
language sql
immutable
set search_path to ''
as $$
  select (array['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'])[extract(dow from p_data)::integer + 1]
         || ', '
         || case when p_styl = 1 then to_char(p_data, 'DD/MM') || '.' || to_char(p_data, 'YYYY')
                 else to_char(p_data, 'DD.MM.YYYY') end;
$$;
revoke all on function public.automat_opis_dnia(date, integer) from public, anon, authenticated;

-- Wszystko o zajęciach w danym dniu (jak grafik na stronie): klucze, nazwa, godziny, limit, odwołanie,
-- ręczne przywrócenie, minimum osób i termin auto-odwołania, minuty do startu (czas klubu).
-- Zwraca null, gdy takich zajęć tego dnia nie ma (grafik pokazuje dni pon–pt).
create or replace function public.automat_zajecia(p_id text, p_data date)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_klucz text;
  v_klucze text[];
  v_straz text[];
  v_dzien text;
  v_tytul text;
  t_start text; t_end text; t_trainer text; t_limit integer;
  o_start text; o_end text; o_trainer text; o_limit integer;
  v_odw boolean;
  v_start text;
  v_hm text;
  v_minut numeric;
  v_min integer;
  v_termin integer;
  v_zasady record;
begin
  if p_id is null or p_id !~ '^(j_)?[0-9]+$' or p_data is null then
    return null;
  end if;
  if extract(isodow from p_data) > 5 then
    return null;
  end if;
  v_klucz := p_id || '_' || to_char(p_data, 'DD/MM');
  v_klucze := array(select distinct x from unnest(array[
                 v_klucz,
                 p_id || '_' || extract(day from p_data)::integer || '/' || extract(month from p_data)::integer,
                 p_id || '_' || to_char(p_data, 'YYYY-MM-DD')]) x);
  v_straz := array(select 'auto_cancel_guard_' || x from unnest(v_klucze) x);

  if p_id like 'j\_%' then
    select j.title, j.start_time, j.end_time, j.trainer, j.limit_miejsc
      into v_tytul, t_start, t_end, t_trainer, t_limit
      from public.zajecia_jednorazowe j
     where j.id::text = substring(p_id from 3)
       and j.display_date in (to_char(p_data, 'DD/MM'), extract(day from p_data)::integer || '/' || extract(month from p_data)::integer)
     limit 1;
  else
    v_dzien := (array['pon', 'wt', 'sr', 'czw', 'pt'])[extract(isodow from p_data)::integer];
    select g.title, g.start, g."end", g.trainer, g."limit"
      into v_tytul, t_start, t_end, t_trainer, t_limit
      from public.grafik_zajec g
     where g.id::text = p_id
       and coalesce(g.days ->> v_dzien, '') not in ('', 'false', '0', 'null')
     limit 1;
  end if;
  if not found then
    return null;
  end if;

  select n.start, n."end", n.trainer, n."limit" into o_start, o_end, o_trainer, o_limit
    from public.nadpisania_zajec n
   where n.class_key = any (v_klucze)
   order by n.id desc
   limit 1;
  select coalesce(bool_or(coalesce(n.is_odwolane, false) or coalesce(n.is_usuniete, false)), false) into v_odw
    from public.nadpisania_zajec n
   where n.class_key = any (v_klucze);

  v_start := coalesce(nullif(o_start, ''), t_start);
  v_hm := coalesce(substring(coalesce(v_start, '') from '^[0-9]{1,2}:[0-9]{2}'), '00:00');
  v_minut := extract(epoch from ((p_data + v_hm::time) - (now() at time zone 'Europe/Warsaw'))) / 60;

  select * into v_zasady from public.club_booking_rules r order by r.created_at desc limit 1;
  if found then
    select max((e.value #>> '{}')::numeric)::integer into v_min
      from jsonb_each(coalesce(v_zasady.min_participants_per_class, '{}'::jsonb)) e
     where jsonb_typeof(e.value) = 'number' and public.grafik_nazwy_pasuja(e.key, v_tytul);
    v_min := coalesce(v_min, v_zasady.min_participants);
    select max((e.value #>> '{}')::numeric)::integer into v_termin
      from jsonb_each(coalesce(v_zasady.auto_cancel_deadline_per_class, '{}'::jsonb)) e
     where jsonb_typeof(e.value) = 'number' and public.grafik_nazwy_pasuja(e.key, v_tytul);
    v_termin := coalesce(v_termin, v_zasady.auto_cancel_deadline_minutes);
  end if;

  return jsonb_build_object(
    'id', p_id,
    'data', p_data,
    'klucz', v_klucz,
    'klucze', to_jsonb(v_klucze),
    'tytul', coalesce(v_tytul, ''),
    'start', v_start,
    'end', coalesce(o_end, t_end),
    'trainer', coalesce(o_trainer, t_trainer),
    'limit', coalesce(nullif(o_limit, 0), nullif(t_limit, 0), 12),
    'odwolane', v_odw,
    'przywrocone', exists (
       select 1 from public.booking_logs b
        where b.action_type = 'CLASS_MANUAL_RESTORED'
          and (b.rule_applied = any (v_straz)
               or b.payload ->> 'class_key' = any (v_klucze)
               or (jsonb_typeof(b.payload -> 'variant_keys') = 'array' and b.payload -> 'variant_keys' ?| v_klucze))),
    'straznik', exists (
       select 1 from public.booking_logs b
        where b.action_type in ('CLASS_AUTO_CANCELLED', 'CLASS_AUTO_CANCELLED_ON_UNENROLL', 'CLASS_MANUAL_RESTORED')
          and b.rule_applied = any (v_straz)),
    'min', v_min,
    'termin', v_termin,
    'minut', v_minut
  );
end;
$$;
revoke all on function public.automat_zajecia(text, date) from public, anon, authenticated;

-- Kto może uruchomić automat: serwer (tajny klucz automatów) albo zalogowana osoba.
-- Funkcja i tak sama sprawdza wszystkie warunki – wywołanie bez spełnionych warunków niczego nie zmienia.
create or replace function public.automat_uprawniony(p_token text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select auth.uid() is not null or public.automaty_token_ok(p_token);
$$;
revoke all on function public.automat_uprawniony(text) from public, anon, authenticated;

-- Jedna czynność naraz dla tych samych zajęć (ten sam klucz co odwolaj_zajecia_za_malo_osob)
create or replace function public.automat_blokada(p_id text, p_data date)
returns void
language sql
set search_path to ''
as $$
  select pg_advisory_xact_lock(hashtext('odwolanie_' || p_id || '_' || p_data::text));
$$;
revoke all on function public.automat_blokada(text, date) from public, anon, authenticated;

-- 3. Zwolnienie krzesełka po upływie czasu gotowości
create or replace function public.automat_zwolnij_krzeselko(p_id text, p_data date, p_klient_id bigint, p_token text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  z jsonb;
  v_klucze text[];
  v_cutoff integer;
  v_minut numeric;
  v_start text;
  v_end text;
  v_tytul text;
begin
  if not public.automat_uprawniony(p_token) then
    return jsonb_build_object('ok', false, 'powod', 'brak uprawnień');
  end if;
  if p_id is null or p_id !~ '^(j_)?[0-9]+$' or p_data is null or p_klient_id is null then
    return jsonb_build_object('ok', false, 'powod', 'złe dane');
  end if;
  perform public.automat_blokada(p_id, p_data);
  z := public.automat_zajecia(p_id, p_data);
  if z is null then
    return jsonb_build_object('ok', false, 'powod', 'brak zajęć');
  end if;
  if (z ->> 'odwolane')::boolean then
    return jsonb_build_object('ok', false, 'powod', 'zajęcia odwołane');
  end if;
  v_klucze := array(select jsonb_array_elements_text(z -> 'klucze'));

  select coalesce(zz.waitlist_cutoff_minutes, 30) into v_cutoff
    from public.zapisy_zajec zz
   where zz.class_key = any (v_klucze) and zz.klient_id = p_klient_id and zz.status = 'krzesełko'
   order by zz.id
   limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'brak na liście rezerwowej');
  end if;
  v_minut := (z ->> 'minut')::numeric;
  if not (v_minut <= v_cutoff and v_minut >= 0) then
    return jsonb_build_object('ok', false, 'powod', 'jeszcze nie czas');
  end if;

  v_tytul := z ->> 'tytul';
  v_start := z ->> 'start';
  v_end := z ->> 'end';

  delete from public.zapisy_zajec zz where zz.class_key = any (v_klucze) and zz.klient_id = p_klient_id;
  perform public.automat_zwroc_wejscie(p_klient_id);
  if exists (select 1 from public.klienci kl where kl.id = p_klient_id) then
    insert into public.transakcje (klient_id, typ_operacji, class_key, opis)
    values (p_klient_id, 'zajecia_wypis', z ->> 'klucz',
            'Automatyczne zwolnienie z krzesełka: ' || v_tytul || ' (' || public.automat_opis_dnia(p_data, 1) || ' '
            || coalesce(v_start, '') || '-' || coalesce(v_end, '') || ', ' || public.automat_czas_trwania(v_start, v_end)
            || ') - upłynął wybrany czas gotowości (' || v_cutoff || ' min przed startem). Zwrócono 1 wejście.');
  end if;
  insert into public.booking_logs (action_type, status, reason, rule_applied, payload)
  values ('WAITLIST_CUTOFF_EXPIRED', 'SUCCESS',
          'Klubowicz ID:' || p_klient_id || ' usunięty z listy rezerwowej ' || (z ->> 'klucz') || ' (upłynął limit ' || v_cutoff || ' min).',
          'waitlist_cutoff_auto_removal',
          jsonb_build_object('class_key', z ->> 'klucz', 'klient_id', p_klient_id, 'cutoff_minutes', v_cutoff));

  return jsonb_build_object('ok', true, 'push', jsonb_build_array(jsonb_build_object(
    'ids', jsonb_build_array(p_klient_id),
    'title', 'Zwolniono miejsce na liście rezerwowej: ' || v_tytul,
    'body', 'Zostałeś automatycznie wypisany z listy rezerwowej treningu ' || v_tytul || ' (' || to_char(p_data, 'DD/MM') || ' '
            || coalesce(v_start, '') || '), ponieważ do zajęć zostało mniej niż ' || v_cutoff || ' min. Zwrócono wejście.')));
end;
$$;
revoke all on function public.automat_zwolnij_krzeselko(text, date, bigint, text) from public;
grant execute on function public.automat_zwolnij_krzeselko(text, date, bigint, text) to anon, authenticated;

-- 4. Awans z listy rezerwowej na listę główną
--    p_w_tle: true – automat serwera (co 5 minut), false – zaraz po wypisaniu się kogoś (inne opisy w historii).
create or replace function public.automat_awansuj(p_id text, p_data date, p_klient_id bigint, p_w_tle boolean default true, p_token text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  z jsonb;
  v_klucze text[];
  r record;
  v_minut numeric;
  v_glowna integer;
  v_nazwa text;
  v_start text;
  v_end text;
  v_tytul text;
begin
  if not public.automat_uprawniony(p_token) then
    return jsonb_build_object('ok', false, 'powod', 'brak uprawnień');
  end if;
  if p_id is null or p_id !~ '^(j_)?[0-9]+$' or p_data is null or p_klient_id is null then
    return jsonb_build_object('ok', false, 'powod', 'złe dane');
  end if;
  perform public.automat_blokada(p_id, p_data);
  z := public.automat_zajecia(p_id, p_data);
  if z is null then
    return jsonb_build_object('ok', false, 'powod', 'brak zajęć');
  end if;
  if (z ->> 'odwolane')::boolean then
    return jsonb_build_object('ok', false, 'powod', 'zajęcia odwołane');
  end if;
  v_klucze := array(select jsonb_array_elements_text(z -> 'klucze'));
  v_minut := (z ->> 'minut')::numeric;

  select zz.id, zz.created_at, coalesce(zz.waitlist_cutoff_minutes, 30) as cutoff into r
    from public.zapisy_zajec zz
   where zz.class_key = any (v_klucze) and zz.klient_id = p_klient_id and zz.status = 'krzesełko'
   order by zz.created_at nulls last, zz.id
   limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'brak na liście rezerwowej');
  end if;
  if not (v_minut > r.cutoff) then
    return jsonb_build_object('ok', false, 'powod', 'minął czas gotowości');
  end if;
  select count(distinct zz.klient_id) into v_glowna
    from public.zapisy_zajec zz
   where zz.class_key = any (v_klucze) and zz.status = 'zapisany';
  if v_glowna >= (z ->> 'limit')::integer then
    return jsonb_build_object('ok', false, 'powod', 'brak wolnych miejsc');
  end if;
  -- kolejność: nikt wcześniej zapisany na rezerwę (i jeszcze gotowy) nie czeka przed tą osobą
  if exists (
    select 1 from public.zapisy_zajec w
     where w.class_key = any (v_klucze) and w.status = 'krzesełko' and w.klient_id <> p_klient_id
       and (coalesce(w.created_at, '-infinity'::timestamptz), w.id) < (coalesce(r.created_at, '-infinity'::timestamptz), r.id)
       and v_minut > coalesce(w.waitlist_cutoff_minutes, 30)) then
    return jsonb_build_object('ok', false, 'powod', 'ktoś czeka wcześniej');
  end if;

  update public.zapisy_zajec zz set status = 'zapisany'
   where zz.class_key = any (v_klucze) and zz.klient_id = p_klient_id;

  select nullif(trim(coalesce(kl."Imię", '') || ' ' || coalesce(kl."Nazwisko", '')), '') into v_nazwa
    from public.klienci kl where kl.id = p_klient_id;
  v_nazwa := coalesce(v_nazwa, 'Klubowicz #' || p_klient_id);
  v_tytul := z ->> 'tytul';
  v_start := z ->> 'start';
  v_end := z ->> 'end';

  insert into public.transakcje (klient_id, typ_operacji, class_key, opis)
  values (p_klient_id, 'awans_z_krzesełka', z ->> 'klucz',
          v_nazwa || ' - Automatyczny awans z listy rezerwowej na listę główną: ' || v_tytul || ' ('
          || public.automat_opis_dnia(p_data, case when p_w_tle then 1 else 2 end) || ' '
          || coalesce(v_start, '') || '-' || coalesce(v_end, '') || ', ' || public.automat_czas_trwania(v_start, v_end)
          || '). Status: ✅ Lista główna.');
  insert into public.booking_logs (action_type, status, reason, rule_applied, payload)
  values ('WAITLIST_PROMOTION', 'SUCCESS',
          v_nazwa || ' (ID:' || p_klient_id || ') awansowany ' || case when p_w_tle then 'automatycznie w tle ' else '' end
          || 'na listę główną w ' || (z ->> 'klucz'),
          case when p_w_tle then 'waitlist_background_promotion' else 'waitlist_auto_promotion' end,
          jsonb_build_object('klient_id', p_klient_id, 'klient_nazwa', v_nazwa, 'class_key', z ->> 'klucz', 'zapis_id', r.id));

  return jsonb_build_object('ok', true, 'push', jsonb_build_array(jsonb_build_object(
    'ids', jsonb_build_array(p_klient_id),
    'title', 'Jesteś na liście głównej: ' || v_tytul || '!',
    'body', 'Zwolniło się miejsce! Zostałeś przeniesiony z listy rezerwowej na listę główną treningu ' || v_tytul
            || ' (' || to_char(p_data, 'DD/MM') || ' ' || coalesce(v_start, '') || ').')));
end;
$$;
revoke all on function public.automat_awansuj(text, date, bigint, boolean, text) from public;
grant execute on function public.automat_awansuj(text, date, bigint, boolean, text) to anon, authenticated;

-- 5. Odwołanie zajęć przy zbyt małej liczbie osób (zwrot wejść wszystkim zapisanym, wypisanie, dziennik)
--    p_po_wypisie: false – automat serwera, true – zaraz po wypisaniu się kogoś (inne opisy, jak dotąd).
create or replace function public.automat_odwolaj(p_id text, p_data date, p_po_wypisie boolean default false, p_token text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  z jsonb;
  v_klucze text[];
  v_min integer;
  v_termin integer;
  v_aktywni integer;
  v_wierszy integer;
  v_ids bigint[];
  v_id bigint;
  v_start text;
  v_end text;
  v_tytul text;
  v_opis text;
begin
  if not public.automat_uprawniony(p_token) then
    return jsonb_build_object('ok', false, 'powod', 'brak uprawnień');
  end if;
  if p_id is null or p_id !~ '^(j_)?[0-9]+$' or p_data is null then
    return jsonb_build_object('ok', false, 'powod', 'złe dane');
  end if;
  perform public.automat_blokada(p_id, p_data);
  z := public.automat_zajecia(p_id, p_data);
  if z is null then
    return jsonb_build_object('ok', false, 'powod', 'brak zajęć');
  end if;
  if (z ->> 'odwolane')::boolean or (z ->> 'przywrocone')::boolean or (z ->> 'straznik')::boolean then
    return jsonb_build_object('ok', false, 'powod', 'odwołane albo przywrócone wcześniej');
  end if;
  v_min := (z ->> 'min')::integer;
  v_termin := (z ->> 'termin')::integer;
  if coalesce(v_min, 0) <= 0 or coalesce(v_termin, 0) <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'brak zasady');
  end if;
  if (z ->> 'minut')::numeric > v_termin then
    return jsonb_build_object('ok', false, 'powod', 'jeszcze nie czas');
  end if;
  v_klucze := array(select jsonb_array_elements_text(z -> 'klucze'));
  select count(*) into v_aktywni from public.zapisy_zajec zz where zz.class_key = any (v_klucze) and zz.status = 'zapisany';
  if v_aktywni >= v_min then
    return jsonb_build_object('ok', false, 'powod', 'wystarczająco osób');
  end if;

  v_tytul := z ->> 'tytul';
  v_start := z ->> 'start';
  v_end := z ->> 'end';

  -- odwołanie w grafiku (jak odwolaj_zajecia_za_malo_osob)
  delete from public.nadpisania_zajec n where n.class_key = any (v_klucze);
  insert into public.nadpisania_zajec (class_key, start, "end", trainer, "limit", is_odwolane, is_usuniete)
  select k, v_start, v_end, z ->> 'trainer', (z ->> 'limit')::integer, true, false from unnest(v_klucze) k;

  -- zwrot wejść i historia każdego zapisanego (także z listy rezerwowej)
  select count(*), array_agg(distinct zz.klient_id) filter (where zz.klient_id is not null)
    into v_wierszy, v_ids
    from public.zapisy_zajec zz where zz.class_key = any (v_klucze);
  v_opis := 'Automatyczne odwołanie zajęć: ' || v_tytul || ' ('
            || public.automat_opis_dnia(p_data, case when p_po_wypisie then 2 else 1 end) || ' '
            || coalesce(v_start, '') || '-' || coalesce(v_end, '') || ', ' || public.automat_czas_trwania(v_start, v_end) || ') '
            || case when p_po_wypisie then 'po wypisaniu uczestnika (pozostało: ' || v_aktywni || '/' || v_min || ' os.).'
                    else 'z powodu zbyt małej liczby osób (' || v_aktywni || '/' || v_min || ').' end
            || ' Zwrócono 1 wejście.';
  foreach v_id in array coalesce(v_ids, '{}'::bigint[]) loop
    if exists (select 1 from public.klienci kl where kl.id = v_id) then
      perform public.automat_zwroc_wejscie(v_id);
      insert into public.transakcje (klient_id, typ_operacji, class_key, opis)
      values (v_id, 'zajecia_wypis', z ->> 'klucz', v_opis);
    end if;
  end loop;

  delete from public.zapisy_zajec zz where zz.class_key = any (v_klucze);

  insert into public.booking_logs (action_type, status, reason, rule_applied, payload)
  values (case when p_po_wypisie then 'CLASS_AUTO_CANCELLED_ON_UNENROLL' else 'CLASS_AUTO_CANCELLED' end, 'SUCCESS',
          'Zajęcia ' || v_tytul || ' (' || (z ->> 'klucz') || ') odwołane '
          || case when p_po_wypisie then 'natychmiast po wypisaniu uczestnika' else 'automatycznie' end
          || ' (' || v_aktywni || '/' || v_min || ' os.). Wypisano ' || v_wierszy || ' osób i zwrócono wejścia.',
          'auto_cancel_guard_' || (z ->> 'klucz'),
          jsonb_build_object('class_key', z ->> 'klucz', 'participants_count', v_aktywni, 'min_required', v_min));

  return jsonb_build_object('ok', true, 'push',
    case when coalesce(cardinality(v_ids), 0) = 0 then '[]'::jsonb
         else jsonb_build_array(jsonb_build_object(
           'ids', to_jsonb(v_ids),
           'title', 'Odwołano trening: ' || v_tytul,
           'body', 'Trening ' || v_tytul || ' w dniu ' || to_char(p_data, 'DD/MM') || ' o godz. ' || coalesce(v_start, '')
                   || case when p_po_wypisie then ' został automatycznie odwołany z powodu zbyt małej liczby osób ('
                           else ' został odwołany z powodu zbyt małej liczby uczestników (' end
                   || v_aktywni || '/' || v_min || '). Zwrócono wejście.')) end);
end;
$$;
revoke all on function public.automat_odwolaj(text, date, boolean, text) from public;
grant execute on function public.automat_odwolaj(text, date, boolean, text) to anon, authenticated;

-- 6. Po wypisaniu się kogoś (wywołuje strona): najpierw sprawdzenie odwołania (jak dotąd),
--    a jeśli zajęcia trwają – awans z listy rezerwowej na wolne miejsca.
--    p_odwolanie = false – tylko awans (np. wypisanie z powodu blokady albo zawieszenia karnetu).
create or replace function public.automat_po_wypisie(p_id text, p_data date, p_odwolanie boolean default true)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  r jsonb;
  w record;
  v_push jsonb := '[]'::jsonb;
  v_klucze text[];
  z jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'odwolano', false, 'push', '[]'::jsonb);
  end if;
  if p_id is null or p_id !~ '^(j_)?[0-9]+$' or p_data is null then
    return jsonb_build_object('ok', false, 'odwolano', false, 'push', '[]'::jsonb);
  end if;
  perform public.automat_blokada(p_id, p_data);
  if p_odwolanie then
    r := public.automat_odwolaj(p_id, p_data, true, null);
    if (r ->> 'ok')::boolean then
      return jsonb_build_object('ok', true, 'odwolano', true, 'push', r -> 'push');
    end if;
  end if;
  z := public.automat_zajecia(p_id, p_data);
  if z is not null then
    v_klucze := array(select jsonb_array_elements_text(z -> 'klucze'));
    for w in
      select zz.klient_id from public.zapisy_zajec zz
       where zz.class_key = any (v_klucze) and zz.status = 'krzesełko' and zz.klient_id is not null
       group by zz.klient_id
       order by min(coalesce(zz.created_at, '-infinity'::timestamptz)), min(zz.id)
    loop
      r := public.automat_awansuj(p_id, p_data, w.klient_id, false, null);
      if (r ->> 'ok')::boolean then
        v_push := v_push || (r -> 'push');
      elsif r ->> 'powod' = 'brak wolnych miejsc' then
        exit;
      end if;
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'odwolano', false, 'push', v_push);
end;
$$;
revoke all on function public.automat_po_wypisie(text, date, boolean) from public, anon;
grant execute on function public.automat_po_wypisie(text, date, boolean) to authenticated;
