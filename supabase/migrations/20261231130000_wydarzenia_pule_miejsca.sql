-- Wydarzenia: zmiana liczby miejsc w puli przez administratora zmienia też liczbę wszystkich miejsc puli, 10.12.2026
--
-- Przed zmianą: pula ma dwie liczby – wolne miejsca (liczba_miejsc) i wszystkie miejsca puli (miejsca_poczatkowe;
-- z nich kafelek liczy „wolne/wszystkie” i pasek). Gdy administrator zmniejszał liczbę miejsc w formularzu (np. 7 → 6),
-- zmieniały się tylko wolne miejsca, a „wszystkie” zostawały (7) – kafelek pokazywał „6/7”, jakby jedno miejsce
-- się sprzedało.
--
-- Po zmianie: zmiana zrobiona w formularzu (wpisana − wczytana) przesuwa o tyle samo obie liczby, więc liczba
-- sprzedanych miejsc (wszystkie − wolne) się nie zmienia. Nowe pule – bez zmian (wszystkie = wpisana liczba).
-- Cofnięcie: supabase/rollback/20261231130000_wydarzenia_pule_miejsca.sql

create or replace function public.wydarzenie_progi_zapisz(p_wydarzenie_id bigint, p_progi jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_progi jsonb := case when jsonb_typeof(p_progi) = 'array' then p_progi else '[]'::jsonb end;
  v_el jsonb;
  v_i integer := 0;
  v_id bigint;
  v_liczba integer;
  v_wczytana integer;
  v_pocz integer;
  v_do date;
  v_od date;
begin
  if not public.is_admin() then
    raise exception 'Pule cenowe zmienia tylko administrator.' using errcode = '42501';
  end if;
  perform 1 from public.wydarzenia w where w.id = p_wydarzenie_id for update;
  if not found then
    raise exception 'Nie znaleziono wydarzenia.';
  end if;

  delete from public.wydarzenia_progi_cenowe p
   where p.wydarzenie_id = p_wydarzenie_id
     and p.id not in (select (e ->> 'id')::bigint from jsonb_array_elements(v_progi) e
                       where jsonb_typeof(e) = 'object' and coalesce(e ->> 'id', '') ~ '^\d{1,18}$');

  for v_el in select e from jsonb_array_elements(v_progi) e loop
    continue when jsonb_typeof(v_el) <> 'object';
    continue when coalesce(trim(v_el ->> 'cena'), '') = '' or coalesce(v_el ->> 'data_do', '') !~ '^\d{4}-\d{2}-\d{2}$';
    v_i := v_i + 1;
    v_do := (v_el ->> 'data_do')::date;
    v_od := case when coalesce(v_el ->> 'data_od', '') ~ '^\d{4}-\d{2}-\d{2}$' then (v_el ->> 'data_od')::date end;
    v_liczba := greatest(0, coalesce(case when coalesce(v_el ->> 'liczba_miejsc', '') ~ '^-?\d{1,9}$'
                                          then (v_el ->> 'liczba_miejsc')::integer end, 0));
    v_wczytana := case when coalesce(v_el ->> 'liczba_wczytana', '') ~ '^-?\d{1,9}$' then (v_el ->> 'liczba_wczytana')::integer end;
    v_pocz := greatest(v_liczba, coalesce(case when coalesce(v_el ->> 'miejsca_poczatkowe', '') ~ '^\d{1,9}$'
                                               then (v_el ->> 'miejsca_poczatkowe')::integer end, 0));
    v_id := null;
    if coalesce(v_el ->> 'id', '') ~ '^\d{1,18}$' then
      update public.wydarzenia_progi_cenowe p
         set cena = trim(v_el ->> 'cena'), data_od = v_od, data_do = v_do, kolejnosc = v_i,
             liczba_miejsc = case when v_wczytana is null then v_liczba
                                  else greatest(0, coalesce(p.liczba_miejsc, 0) + v_liczba - v_wczytana) end,
             miejsca_poczatkowe = case when v_wczytana is null then v_pocz
                                       else greatest(0, coalesce(p.liczba_miejsc, 0) + v_liczba - v_wczytana,
                                                     greatest(coalesce(p.miejsca_poczatkowe, 0), coalesce(p.liczba_miejsc, 0))
                                                       + v_liczba - v_wczytana) end
       where p.id = (v_el ->> 'id')::bigint and p.wydarzenie_id = p_wydarzenie_id
      returning p.id into v_id;
    end if;
    if v_id is null then
      insert into public.wydarzenia_progi_cenowe
        (wydarzenie_id, cena, data_od, data_do, liczba_miejsc, miejsca_poczatkowe, kolejnosc, wyprzedana_dnia)
      values (p_wydarzenie_id, trim(v_el ->> 'cena'), v_od, v_do, v_liczba, v_pocz, v_i,
              case when v_liczba <= 0 and coalesce(v_el ->> 'wyprzedana_dnia', '') ~ '^\d{4}-\d{2}-\d{2}$'
                   then (v_el ->> 'wyprzedana_dnia')::date end);
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'liczba', v_i);
end;
$$;
revoke all on function public.wydarzenie_progi_zapisz(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.wydarzenie_progi_zapisz(bigint, jsonb) to authenticated;
