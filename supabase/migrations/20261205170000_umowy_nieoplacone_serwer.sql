-- Umowy (karnet na umowę) z nieopłaconą ratą – blokada i wypisanie wykonywane przez serwer, punktualnie.
-- Dotąd robiła to przeglądarka administratora, gdy otworzył stronę główną (więc np. we wrześniu blokady weszły dopiero 5.).
-- Zasady (decyzja właściciela z 04.12.2026):
--   brak wpłaty do 3. dnia miesiąca -> od 4. dnia blokada zapisów do końca NASTĘPNEGO miesiąca (jak dotąd),
--   brak wpłaty do 5. dnia          -> od 6. dnia wypisanie ze wszystkich przyszłych zajęć (dotąd 7. dnia).
--   Nic więcej: bez zwrotów wejść (umowa nie ma wejść) i bez przesuwania z listy rezerwowej
--   (zwolnione miejsca obsługują zwykłe automaty grafiku, jak przy każdym wypisie).
-- Wpłata (online albo „Przedłuż”/„Odblokuj” u administratora) zdejmuje blokadę jak dotąd.
--   umowy_nieoplacone(...) – uruchamiana przez serwer co 5 minut (trasa /api/automaty, tajny klucz automatów)
--                            albo przez administratora; powtórne wywołanie niczego nie dubluje.
-- Cofnięcie: supabase/rollback/20261205170000_umowy_nieoplacone_serwer.sql

-- Karnet na umowę – jak isContractPass w aplikacji
create or replace function public.umowa_karnet(k jsonb)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select coalesce(jsonb_typeof(k) = 'object', false) and (
    coalesce(k ->> 'isContract12M', '') = 'true'
    or lower(coalesce(k ->> 'typKarnetu', k ->> 'typ_karnetu', '')) like '%umowa%'
    or lower(coalesce(nullif(k ->> 'nazwa', ''), k ->> 'pass', '')) like '%umowa%');
$$;
revoke all on function public.umowa_karnet(jsonb) from public, anon, authenticated;

create or replace function public.umowy_nieoplacone(
  p_token text default null,
  p_teraz timestamptz default null,
  p_klient_id bigint default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $$
declare
  c_powod constant text := 'Nieopłacenie karnetu na umowę (brak wpłaty do 3. dnia miesiąca)';
  v_teraz timestamptz := coalesce(p_teraz, now());
  v_dzis date;
  v_dzien integer;
  v_pierwszy date;
  v_koniec text;
  c record;
  zp record;
  v jsonb;
  v_nowe jsonb;
  k jsonb;
  i integer;
  v_id text;
  v_data date;
  v_start text;
  v_klucze text[];
  v_zrobione text[];
  v_wypisano integer;
  v_zablokowani bigint[] := '{}';
  v_wypisani jsonb := '[]'::jsonb;
begin
  if not (public.automaty_token_ok(p_token) or public.is_admin()) then
    return jsonb_build_object('ok', false, 'powod', 'brak uprawnień');
  end if;
  v_dzis := (v_teraz at time zone 'Europe/Warsaw')::date;
  v_dzien := extract(day from v_dzis)::integer;
  if v_dzien < 4 then
    return jsonb_build_object('ok', true, 'zablokowani', '[]'::jsonb, 'wypisani', '[]'::jsonb);
  end if;
  v_pierwszy := date_trunc('month', v_dzis)::date;
  v_koniec := to_char((date_trunc('month', v_dzis) + interval '2 months - 1 day')::date, 'YYYY-MM-DD');

  for c in
    select kl.id, kl."blokadaDo", kl."powodBlokady", kl.umowa_oplacona_do, kl."karnetyKlubowicza" as karnety,
           nullif(trim(coalesce(kl."Imię", '') || ' ' || coalesce(kl."Nazwisko", '')), '') as nazwa
      from public.klienci kl
     where (p_klient_id is null or kl.id = p_klient_id)
       and (kl.umowa_oplacona_do is null or kl.umowa_oplacona_do < v_pierwszy)
       and kl."karnetyKlubowicza" is not null
     for update
  loop
    v := c.karnety;
    if jsonb_typeof(v) = 'string' then
      begin
        v := (v #>> '{}')::jsonb;
      exception when others then
        continue;
      end;
    end if;
    if v is null or jsonb_typeof(v) <> 'array'
       or not exists (select 1 from jsonb_array_elements(v) e where public.umowa_karnet(e)) then
      continue;
    end if;

    -- 1. blokada zapisów (od 4. dnia), jeśli nie ma już trwającej blokady za umowę
    if not (coalesce(c."powodBlokady", '') = c_powod and coalesce(c."blokadaDo", '') >= to_char(v_dzis, 'YYYY-MM-DD')) then
      v_nowe := '[]'::jsonb;
      for i in 0 .. jsonb_array_length(v) - 1 loop
        k := v -> i;
        if public.umowa_karnet(k) then
          k := k || jsonb_build_object('blokadaDo', v_koniec, 'powodBlokady', c_powod);
        end if;
        v_nowe := v_nowe || jsonb_build_array(k);
      end loop;
      update public.klienci
         set "blokadaDo" = v_koniec, "powodBlokady" = c_powod, "karnetyKlubowicza" = v_nowe
       where id = c.id;
      insert into public.booking_logs (action_type, status, reason, rule_applied, payload)
      values ('CONTRACT_UNPAID_BLOCKED', 'BLOCKED',
              'Klubowicz ID:' || c.id || ' zablokowany z powodu braku wpłaty do 3. dnia miesiąca.',
              'contract_payment_day_4_enforcement',
              jsonb_build_object('klient_id', c.id, 'umowa_oplacona_do', c.umowa_oplacona_do, 'blokada_do', v_koniec, 'zrodlo', 'serwer'));
      v_zablokowani := v_zablokowani || c.id;
    end if;

    -- 2. wypisanie ze wszystkich przyszłych zajęć (od 6. dnia)
    if v_dzien >= 6 then
      v_wypisano := 0;
      v_zrobione := '{}';
      for zp in
        select zz.class_key from public.zapisy_zajec zz
         where zz.klient_id = c.id and zz.class_key like '%\_%'
         group by zz.class_key
      loop
        v_id := substring(zp.class_key from '^(.*)_[^_]+$');
        if v_id is null or v_id !~ '^(j_)?[0-9]+$' then
          continue;
        end if;
        v_data := public.karnet_data_zajec(zp.class_key, v_dzis);
        if v_data is null or v_data < v_dzis - 1 or (v_id || '|' || v_data) = any (v_zrobione) then
          continue;
        end if;
        v_klucze := array[v_id || '_' || to_char(v_data, 'DD/MM'),
                          v_id || '_' || extract(day from v_data)::integer || '/' || extract(month from v_data)::integer,
                          v_id || '_' || to_char(v_data, 'YYYY-MM-DD')];
        -- godzina rozpoczęcia (zmiana w nadpisaniach ma pierwszeństwo); tylko zajęcia, które jeszcze się nie zaczęły
        select n.start into v_start from public.nadpisania_zajec n
         where n.class_key = any (v_klucze) and coalesce(n.start, '') <> '' order by n.id desc limit 1;
        if v_start is null then
          if v_id like 'j\_%' then
            select j.start_time into v_start from public.zajecia_jednorazowe j where j.id::text = substring(v_id from 3);
          else
            select g.start into v_start from public.grafik_zajec g where g.id::text = v_id;
          end if;
        end if;
        v_start := coalesce(substring(coalesce(v_start, '') from '^(?:[01]?[0-9]|2[0-3]):[0-5][0-9]'), '00:00');
        if (v_data + v_start::time) <= (v_teraz at time zone 'Europe/Warsaw') then
          continue;
        end if;
        v_zrobione := v_zrobione || (v_id || '|' || v_data);
        perform public.automat_blokada(v_id, v_data);
        delete from public.zapisy_zajec zz where zz.klient_id = c.id and zz.class_key = any (v_klucze);
        if not found then
          continue;
        end if;
        v_wypisano := v_wypisano + 1;
      end loop;

      if v_wypisano > 0 then
        insert into public.transakcje (klient_id, typ_operacji, opis)
        values (c.id, 'zajecia_wypis',
                'Automatycznie wypisano z ' || v_wypisano || ' przyszłych zajęć z powodu blokady konta (' || c_powod
                || ').');
        insert into public.booking_logs (action_type, status, reason, rule_applied, payload)
        values ('CONTRACT_UNPAID_UNENROLLED', 'SUCCESS',
                coalesce(c.nazwa, 'Klubowicz') || ' (ID:' || c.id || ') wypisany z ' || v_wypisano
                || ' przyszłych zajęć – brak wpłaty raty umowy do 5. dnia miesiąca.',
                'contract_payment_day_6_unenroll',
                jsonb_build_object('klient_id', c.id, 'wypisano', v_wypisano, 'zajecia', to_jsonb(v_zrobione)));
        v_wypisani := v_wypisani || jsonb_build_object('klient_id', c.id, 'zajec', v_wypisano);
      end if;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'dzien', v_dzien, 'zablokowani', to_jsonb(v_zablokowani), 'wypisani', v_wypisani);
end;
$$;
revoke all on function public.umowy_nieoplacone(text, timestamptz, bigint) from public;
grant execute on function public.umowy_nieoplacone(text, timestamptz, bigint) to anon, authenticated;
