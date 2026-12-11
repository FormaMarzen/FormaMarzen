-- W8 (11.12.2026): osoba dopisana ręcznie przez administratora (wpis ręczny albo klubowicz z wyszukiwarki) dostaje cenę
-- i zajmuje miejsce w puli. Decyzje właściciela: pole „Cena” w formularzu podpowiada dzisiejszą cenę, administrator może
-- ją zmienić (puste pole = bez ceny); osoba zajmuje miejsce w bieżącej puli (gdy w niej brak – w następnej); osoba z ceną
-- dostaje przyciski 💵/↩️ (status „Oczekuje”, wpłatę zapisuje się przyciskiem). Brak wolnych miejsc – osoba i tak
-- jest dopisana, a administrator dostaje informację („bez_miejsca”).
-- Reszta funkcji jak w 20261231268000_wydarzenia_formularz_status_z_wplat.sql.
-- Cofnięcie: supabase/rollback/20261231272000_wydarzenia_reczny_uczestnik_cena.sql

create or replace function public.wydarzenie_uczestnicy_zapisz(p_wydarzenie_id bigint, p_lista jsonb, p_znane jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_lista jsonb := coalesce(p_lista, '[]'::jsonb);
  v_znane jsonb := case when jsonb_typeof(p_znane) = 'array' then p_znane else '[]'::jsonb end;
  v_el jsonb;
  v_i integer := 0;
  v_row bigint;
  v_klient bigint;
  v_status text;
  v_przed text;
  v_teraz text;
  v_cena numeric;
  v_bez_zmiany jsonb := '[]'::jsonb;
  v_osoba text;
  v_nowe bigint[] := '{}';
  v_konflikty jsonb := '[]'::jsonb;
  v_pominieci jsonb := '[]'::jsonb;
  v_zostawieni jsonb := '[]'::jsonb;
  v_zostawieni_id bigint[] := '{}';
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_c jsonb;
  v_cena_nowa numeric;
  v_zadatek numeric;
  v_pula bigint;
  v_bez_miejsca jsonb := '[]'::jsonb;
begin
  if not public.is_admin() then
    raise exception 'Listę uczestników zmienia tylko administrator.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.wydarzenia w where w.id = p_wydarzenie_id) then
    raise exception 'Nie znaleziono wydarzenia.';
  end if;
  if jsonb_typeof(v_lista) <> 'array' then
    raise exception 'Nieprawidłowa lista uczestników.';
  end if;

  -- usunięci: byli w formularzu (p_znane), a nie ma ich na zapisywanej liście; miejsce z puli wraca.
  -- W4: osoba z wpłatą (wplacono > 0) nie jest usuwana – zwrot pieniędzy zapisuje „Rezygnacja”.
  with usunieci as (
    delete from public.wydarzenia_uczestnicy x
     where x.wydarzenie_id = p_wydarzenie_id
       and x.id in (select (e #>> '{}')::bigint from jsonb_array_elements(v_znane) e
                     where (e #>> '{}') ~ '^\d{1,18}$')
       and x.id not in (select (e ->> 'rowId')::bigint from jsonb_array_elements(v_lista) e
                         where coalesce(e ->> 'rowId', '') ~ '^\d{1,18}$')
       and x.wplacono <= 0
    returning x.pula_id
  )
  update public.wydarzenia_progi_cenowe p
     set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + s.n
    from (select pula_id, count(*)::integer as n from usunieci
           where pula_id is not null group by pula_id) s
   where p.id = s.pula_id;

  -- osoby z wpłatą, których administrator nie usunął (zostają na liście, strona o nich informuje)
  select coalesce(array_agg(x.id order by x.kolejnosc, x.id), '{}'),
         coalesce(jsonb_agg(coalesce(nullif(trim(x.imie || ' ' || x.nazwisko), ''), 'uczestnik') order by x.kolejnosc, x.id), '[]'::jsonb)
    into v_zostawieni_id, v_zostawieni
    from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = p_wydarzenie_id
     and x.id in (select (e #>> '{}')::bigint from jsonb_array_elements(v_znane) e
                   where (e #>> '{}') ~ '^\d{1,18}$')
     and x.id not in (select (e ->> 'rowId')::bigint from jsonb_array_elements(v_lista) e
                       where coalesce(e ->> 'rowId', '') ~ '^\d{1,18}$');

  for v_el in select e from jsonb_array_elements(v_lista) e loop
    continue when jsonb_typeof(v_el) <> 'object';
    v_i := v_i + 1;
    v_status := coalesce(nullif(v_el ->> 'status_platnosci', ''), 'nieoplacone');
    if v_status not in ('nieoplacone', 'zadatek', 'calosc') then
      v_status := 'nieoplacone';
    end if;
    v_przed := nullif(v_el ->> 'status_przed', '');
    v_osoba := trim(coalesce(v_el ->> 'imie', '') || ' ' || coalesce(v_el ->> 'nazwisko', ''));
    v_klient := null;
    if coalesce(v_el ->> 'id', '') ~ '^\d{1,18}$' then
      select k.id into v_klient from public.klienci k where k.id = (v_el ->> 'id')::bigint;
    end if;

    v_row := null;
    if coalesce(v_el ->> 'rowId', '') ~ '^\d{1,18}$' then
      select x.status_platnosci, x.cena into v_teraz, v_cena
        from public.wydarzenia_uczestnicy x
       where x.id = (v_el ->> 'rowId')::bigint and x.wydarzenie_id = p_wydarzenie_id
       for update;
      if not found then
        -- usunięty w czasie edycji (np. rezygnacja) – nie dodajemy go na nowo
        v_pominieci := v_pominieci || to_jsonb(coalesce(nullif(v_osoba, ''), 'uczestnik'));
        continue;
      end if;
      if v_cena is not null then
        -- osoba z ceną: status wynika z wpłat (💵 gotówka, ↩️ cofnięcie, płatność online) – formularz go nie zmienia
        if v_status is distinct from v_teraz and v_status is distinct from coalesce(v_przed, v_teraz) then
          v_bez_zmiany := v_bez_zmiany || to_jsonb(coalesce(nullif(v_osoba, ''), 'uczestnik'));
        end if;
        v_status := v_teraz;
      elsif v_przed is not null then
        if v_status = v_przed then
          v_status := v_teraz;                      -- bez zmiany w formularzu: zostaje stan z bazy
        elsif v_teraz is distinct from v_przed and v_teraz is distinct from v_status then
          v_konflikty := v_konflikty || to_jsonb(coalesce(nullif(v_osoba, ''), 'uczestnik'));
          v_status := v_teraz;                      -- w bazie zmieniło się w tym czasie: nie nadpisujemy
        end if;
      end if;
      update public.wydarzenia_uczestnicy x
         set status_platnosci = v_status,
             kolejnosc = v_i,
             klient_id = coalesce(v_klient, x.klient_id),
             imie = coalesce(nullif(trim(v_el ->> 'imie'), ''), x.imie),
             nazwisko = coalesce(trim(v_el ->> 'nazwisko'), x.nazwisko),
             email = coalesce(nullif(trim(v_el ->> 'email'), ''), x.email)
       where x.id = (v_el ->> 'rowId')::bigint and x.wydarzenie_id = p_wydarzenie_id
      returning x.id into v_row;
    else
      -- W8: cena od administratora (puste = bez ceny); osoba z ceną zaczyna od „Oczekuje” – wpłata przyciskiem 💵
      v_cena_nowa := case when coalesce(v_el ->> 'cena', '') ~ '^\d{1,7}(\.\d{1,2})?$' then (v_el ->> 'cena')::numeric end;
      if v_cena_nowa is not null and v_cena_nowa <= 0 then
        v_cena_nowa := null;
      end if;
      v_zadatek := null;
      if v_cena_nowa is not null then
        if v_status <> 'nieoplacone' then
          v_bez_zmiany := v_bez_zmiany || to_jsonb(coalesce(nullif(v_osoba, ''), 'uczestnik'));
          v_status := 'nieoplacone';
        end if;
        select public.portfel_liczba(w.zadatek) into v_zadatek from public.wydarzenia w where w.id = p_wydarzenie_id;
        if coalesce(v_zadatek, 0) <= 0 or v_zadatek > v_cena_nowa then
          v_zadatek := null;
        end if;
      end if;
      -- W8: miejsce w puli – bieżąca pula, a gdy w niej brak, następna z wolnymi miejscami
      if v_c is null then
        v_c := public.wydarzenie_cena_dnia(p_wydarzenie_id, v_dzis);
      end if;
      v_pula := null;
      if coalesce(v_c ->> 'etap', 'brak_pul') <> 'brak_pul' then
        select x.id into v_pula
          from public.wydarzenia_progi_cenowe x
         where x.wydarzenie_id = p_wydarzenie_id and x.data_do is not null and x.data_do >= v_dzis
           and public.portfel_liczba(x.cena) is not null and coalesce(x.liczba_miejsc, 0) > 0
         order by (x.id = nullif(v_c ->> 'pula_id', '')::bigint) desc, x.data_do, x.data_od nulls first, x.kolejnosc, x.id
         limit 1
           for update;
        if v_pula is not null then
          update public.wydarzenia_progi_cenowe x set liczba_miejsc = x.liczba_miejsc - 1 where x.id = v_pula;
        else
          v_bez_miejsca := v_bez_miejsca || to_jsonb(coalesce(nullif(v_osoba, ''), 'uczestnik'));
        end if;
      end if;
      insert into public.wydarzenia_uczestnicy (wydarzenie_id, klient_id, imie, nazwisko, email, status_platnosci, kolejnosc, zrodlo,
                                                cena, zadatek, cena_opis, pula_id)
      values (p_wydarzenie_id, v_klient, coalesce(trim(v_el ->> 'imie'), ''), coalesce(trim(v_el ->> 'nazwisko'), ''),
              nullif(trim(coalesce(v_el ->> 'email', '')), ''), v_status, v_i, 'admin',
              v_cena_nowa, v_zadatek,
              case when v_cena_nowa is not null
                   then 'cena ustalona przez administratora: ' || case when v_cena_nowa = trunc(v_cena_nowa) then to_char(v_cena_nowa, 'FM9999990') else to_char(v_cena_nowa, 'FM9999990.00') end || ' zł' end,
              v_pula)
      returning id into v_row;
      v_nowe := v_nowe || v_row;
    end if;
  end loop;

  -- osoby zapisane w tym czasie online (nie było ich w formularzu) i osoby z wpłatą, których nie usunięto – na końcu listy
  update public.wydarzenia_uczestnicy x
     set kolejnosc = v_i + r.nr
    from (select y.id, row_number() over (order by y.kolejnosc, y.id)::integer as nr
            from public.wydarzenia_uczestnicy y
           where y.wydarzenie_id = p_wydarzenie_id
             and y.id not in (select (e ->> 'rowId')::bigint from jsonb_array_elements(v_lista) e
                               where coalesce(e ->> 'rowId', '') ~ '^\d{1,18}$')
             and (y.id not in (select (e #>> '{}')::bigint from jsonb_array_elements(v_znane) e
                                where (e #>> '{}') ~ '^\d{1,18}$')
                  or y.id = any (v_zostawieni_id))
             and y.id <> all (v_nowe)) r
   where x.id = r.id;

  return jsonb_build_object('ok', true, 'liczba', v_i, 'konflikty', v_konflikty, 'pominieci', v_pominieci,
                            'zostawieni', v_zostawieni, 'bez_zmiany_statusu', v_bez_zmiany, 'bez_miejsca', v_bez_miejsca);
end;
$function$;
