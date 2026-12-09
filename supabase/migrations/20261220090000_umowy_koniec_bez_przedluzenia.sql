-- Umowy: karnet umowy znika z profilu, gdy klubowicz jej nie przedłużył – 09.12.2026
--
-- Zasady właściciela (08–09.12.2026):
--  * Umowa 12M z opłaconą ostatnią ratą (12 / 12) albo w bonusie za zawieszenie („Bonus / 12”), bez podpisanego
--    przedłużenia: przyciski „Przedłuż umowę” / „Nowa umowa” są widoczne przez ostatni miesiąc i okres bonusu.
--    Brak przedłużenia do końca tego okna → następnego dnia karnet znika z profilu („czysta karta”).
--    Koniec okna = ostatni dzień umowy albo ostatni dzień bonusu za zawieszenie (także bonusu jeszcze
--    nieaktywowanego – jak w planie przedłużenia, umowa_przedluzenie_plan → pokryte_do).
--  * Umowa rozwiązana / nie na 12 miesięcy (np. „10 / 10”) z opłaconą ostatnią ratą: znika dzień po dacie ważności.
--  * Przy tym (jak przy zwykłych karnetach po dniu bufora): utrata ciągłości, rabat za ciągłość = 0, bonus
--    w portfelu wygasa (własne pieniądze zostają) – chyba że klubowicz ma inny karnet, który ciągłość podtrzymuje.
--  * Klubowicz dostaje wiadomość na czacie; wypisanie z przyszłych zajęć (bez karnetu nie może na nie przyjść),
--    o ile nie został mu inny ważny karnet.
--  * Bez zmian: umowa z podpisanym przedłużeniem (prorata / 1 / 12 – zasady nieopłaconych rat), umowa w trakcie
--    (rata < ostatniej – zasady nieopłaconych rat), karnet zawieszony, umowa przygotowana przez administratora
--    i czekająca na podpis (3 dni) – karnet zostaje, dopóki termin podpisu nie minie.
--
-- Funkcja umowy_koniec_usun(p_wykonaj, p_dzis): true – zmienia dane; false – tylko lista (podgląd).
-- p_dzis – dzień „dzisiaj” (domyślnie dziś w Polsce; inny tylko do testów).
-- Harmonogram: co godzinę (minuta 9). Wyłączenie: select cron.unschedule('umowy-koniec');
-- Cofnięcie: supabase/rollback/20261220090000_umowy_koniec_bez_przedluzenia.sql

create or replace function public.umowy_koniec_usun(p_wykonaj boolean default true, p_dzis date default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  dzis date := coalesce(p_dzis, (now() at time zone 'Europe/Warsaw')::date);
  c record;
  v jsonb;
  e jsonb;
  nowe jsonb;
  usuniete jsonb;
  v_rata text;
  v_n integer;
  v_max integer;
  v_bonus boolean;
  w date;
  v_koniec date;
  v_plan jsonb;
  v_ciaglosc boolean;
  v_inny_wazny boolean;
  v_cena numeric;
  v_utrata boolean;
  v_bonus_portfel numeric;
  v_wyp integer;
  v_tresc text;
  lista jsonb := '[]'::jsonb;
begin
  for c in
    select kl.id, kl."karnetyKlubowicza" as karnety
      from public.klienci kl
     where kl."karnetyKlubowicza" is not null
       and jsonb_typeof(kl."karnetyKlubowicza") in ('array', 'string')
     order by kl.id
  loop
    v := public.umowa_karnety_klienta(c.karnety);
    if jsonb_array_length(v) = 0 then
      continue;
    end if;
    nowe := '[]'::jsonb;
    usuniete := '[]'::jsonb;

    for e in select x from jsonb_array_elements(v) with ordinality t(x, o) order by o loop
      v_koniec := null;
      if jsonb_typeof(e) = 'object' and public.umowa_karnet(e)
         and jsonb_typeof(e -> 'przedluzenie') is distinct from 'object'
         and coalesce(e ->> 'zawieszonyOd', '') = '' then
        v_rata := lower(coalesce(e ->> 'rata', ''));
        v_max := coalesce(nullif(substring(v_rata from '/\s*([0-9]{1,3})'), '')::integer, 12);
        v_n := coalesce(substring(v_rata from '^\s*([0-9]{1,3})\s*/')::integer, 0);
        v_bonus := v_rata like '%bonus%' or coalesce(e ->> 'bonusActivated', '') = 'true';
        w := public.karnet_data(e ->> 'waznyDo');
        if w is not null and (v_bonus or (v_n > 0 and v_n >= v_max)) then
          if v_max = 12 then
            v_plan := public.umowa_przedluzenie_plan(e, dzis);
            v_koniec := coalesce(public.karnet_data(v_plan ->> 'pokryte_do'), w);
          else
            v_koniec := w;
          end if;
          if dzis <= v_koniec then
            v_koniec := null;
          elsif exists (select 1 from public.umowy u
                         where u.klient_id = c.id and u.status = 'do_podpisu'
                           and u.szczegoly ->> 'karnet_id' = e ->> 'id'
                           and u.podpisz_do is not null and u.podpisz_do > now()) then
            -- administrator przygotował przedłużenie – czekamy na podpis
            v_koniec := null;
          end if;
        end if;
      end if;

      if v_koniec is null then
        nowe := nowe || jsonb_build_array(e);
      else
        usuniete := usuniete || jsonb_build_array(jsonb_build_object(
          'karnet_id', e ->> 'id', 'nazwa', e ->> 'nazwa', 'rata', e ->> 'rata', 'waznyDo', e ->> 'waznyDo',
          'koniec', v_koniec));
      end if;
    end loop;

    if jsonb_array_length(usuniete) = 0 then
      continue;
    end if;

    -- ciągłość zostaje, jeśli w profilu jest inny karnet, który ją podtrzymuje (umowa albo karnet powyżej 150 zł)
    v_ciaglosc := false;
    v_inny_wazny := false;
    for e in select x from jsonb_array_elements(nowe) x where jsonb_typeof(x) = 'object' loop
      select kk.cena into v_cena from public.katalog_karnetow kk
       where lower(trim(kk.nazwa)) = lower(trim(coalesce(nullif(e ->> 'nazwa', ''), e ->> 'pass', '')))
       order by kk.id limit 1;
      v_cena := coalesce(v_cena, public.portfel_liczba(e ->> 'cena'), 0);
      if (public.umowa_karnet(e) or v_cena > 150)
         and coalesce(public.karnet_data(e ->> 'waznyDo'), dzis) >= dzis then
        v_ciaglosc := true;
      end if;
      if coalesce(public.karnet_data(e ->> 'waznyDo'), dzis) >= dzis then
        v_inny_wazny := true;
      end if;
      v_cena := null;
    end loop;
    v_utrata := not v_ciaglosc;
    v_wyp := null;

    if p_wykonaj then
      perform 1 from public.klienci x where x.id = c.id for update;
      update public.klienci x
         set "karnetyKlubowicza" = case when jsonb_typeof(x."karnetyKlubowicza") = 'string' then to_jsonb(nowe::text) else nowe end,
             "Wygasa" = (select max(public.karnet_data(y ->> 'waznyDo'))::text from jsonb_array_elements(nowe) y
                          where jsonb_typeof(y) = 'object')
       where x.id = c.id;
      -- wypisanie z przyszłych zajęć tylko wtedy, gdy nie został żaden inny ważny karnet
      v_wyp := case when v_inny_wazny then 0 else public.zapisy_wypisz_przyszle(c.id) end;

      insert into public.transakcje (klient_id, typ_operacji, opis)
      select c.id, 'umowa_zakonczona',
             'Automatycznie usunięto karnet umowy „' || coalesce(u ->> 'nazwa', 'umowa') || '” (rata ' || coalesce(u ->> 'rata', '–')
             || ') – umowa zakończona ' || to_char((u ->> 'koniec')::date, 'DD.MM.YYYY') || ' bez przedłużenia.'
             || case when v_wyp > 0 then ' Wypisano z ' || v_wyp || ' przyszłych zajęć.' else '' end
        from jsonb_array_elements(usuniete) u;

      if v_utrata then
        select coalesce(kl.portfel_bonus, 0) into v_bonus_portfel from public.klienci kl where kl.id = c.id;
        update public.klienci
           set "hasLostContinuity" = true,
               has_lost_continuity = true,
               rabat = 0,
               discount = '',
               "systemDiscountOffset" = 0,
               system_discount_offset = 0,
               -- bonus w portfelu wygasa (wyzwalacz portfela: wydatek zużywa najpierw bonus)
               portfel = case when v_bonus_portfel > 0 then coalesce(portfel, 0) - v_bonus_portfel else portfel end
         where id = c.id;
        insert into public.transakcje (klient_id, typ_operacji, kwota, opis)
        values (c.id, 'utrata_ciaglosci', null,
                'Zakończenie umowy bez przedłużenia – utrata ciągłości i rabatu za ciągłość');
        if v_bonus_portfel > 0 then
          insert into public.transakcje (klient_id, typ_operacji, kwota, opis)
          values (c.id, 'bonus_wygasl', -v_bonus_portfel,
                  'Wygaśnięcie bonusu w portfelu (' || public.portfel_tekst(v_bonus_portfel) || ') – zakończenie umowy bez przedłużenia');
        end if;
      end if;

      v_tresc := 'Twoja umowa „' || coalesce(usuniete -> 0 ->> 'nazwa', 'umowa') || '” zakończyła się '
                 || to_char((usuniete -> 0 ->> 'koniec')::date, 'DD.MM.YYYY')
                 || ' i nie została przedłużona, dlatego karnet został usunięty z Twojego profilu.'
                 || case when v_wyp > 0 then ' Wypisaliśmy Cię też z zaplanowanych zajęć (' || v_wyp || ').' else '' end
                 || ' Aby dalej trenować, kup nowy karnet w zakładce Karnet albo skontaktuj się z klubem.';
      insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
      values (5000, 'Forma Marzeń (System)', null, c.id, null, v_tresc, false, false, '{}'::jsonb);

      insert into public.karnety_bufor_dziennik (klient_id, akcja, karnet, szczegoly)
      select c.id, 'umowa_zakonczona', u ->> 'nazwa',
             u || jsonb_build_object('utrata_ciaglosci', v_utrata, 'wypisano', v_wyp)
        from jsonb_array_elements(usuniete) u;
    end if;

    lista := lista || jsonb_build_array(jsonb_build_object(
      'klient_id', c.id, 'usuniete', usuniete, 'utrata_ciaglosci', v_utrata, 'wypisano', v_wyp));
  end loop;

  return jsonb_build_object('dzis', dzis, 'wykonano', p_wykonaj, 'liczba', jsonb_array_length(lista), 'lista', lista);
end;
$$;
revoke all on function public.umowy_koniec_usun(boolean, date) from public, anon, authenticated;

-- Harmonogram: co godzinę, minuta 9 (tylko tam, gdzie jest pg_cron – na produkcji; baza testowa go nie ma)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('umowy-koniec') where exists (select 1 from cron.job where jobname = 'umowy-koniec');
    perform cron.schedule('umowy-koniec', '9 * * * *', 'select public.umowy_koniec_usun(true);');
  end if;
end $$;
