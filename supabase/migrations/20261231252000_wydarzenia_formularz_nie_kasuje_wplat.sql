-- Wydarzenia: zapis formularza administratora nie kasuje wpłat i nie przywraca usuniętych osób (11.12.2026, K2).
-- Dotąd formularz wysyłał status płatności każdej osoby takim, jaki był przy otwarciu formularza. Gdy w tym czasie
-- ktoś zapłacił online (zadatek / całość), zapis formularza cofał status do „nieopłacone”, a baza zerowała kwotę
-- wpłaconą i daty wpłat. Osoba usunięta w tym czasie (np. rezygnacja) była dodawana na nowo.
-- Teraz wydarzenie_uczestnicy_zapisz:
--  * gdy strona podaje status z chwili otwarcia formularza (status_przed):
--      - status bez zmian w formularzu → status w bazie zostaje (nie nadpisujemy wpłat z tego czasu),
--      - status zmieniony w formularzu, a w bazie w tym czasie też się zmienił → zmiana pominięta (konflikt),
--      - status zmieniony w formularzu, w bazie bez zmian → zapisany jak dotąd,
--  * osoba z formularza, której wiersza już nie ma (usunięta w tym czasie) → nie jest dodawana na nowo,
--  * odpowiedź: konflikty (osoby z pominiętą zmianą statusu) i pominieci (usunięci w tym czasie) – strona je pokazuje.
-- Strona bez status_przed (stara wersja) – status zapisywany jak dotąd.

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
  v_osoba text;
  v_nowe bigint[] := '{}';
  v_konflikty jsonb := '[]'::jsonb;
  v_pominieci jsonb := '[]'::jsonb;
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

  -- usunięci: byli w formularzu (p_znane), a nie ma ich na zapisywanej liście; miejsce z puli wraca
  with usunieci as (
    delete from public.wydarzenia_uczestnicy x
     where x.wydarzenie_id = p_wydarzenie_id
       and x.id in (select (e #>> '{}')::bigint from jsonb_array_elements(v_znane) e
                     where (e #>> '{}') ~ '^\d{1,18}$')
       and x.id not in (select (e ->> 'rowId')::bigint from jsonb_array_elements(v_lista) e
                         where coalesce(e ->> 'rowId', '') ~ '^\d{1,18}$')
    returning x.pula_id
  )
  update public.wydarzenia_progi_cenowe p
     set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + s.n
    from (select pula_id, count(*)::integer as n from usunieci
           where pula_id is not null group by pula_id) s
   where p.id = s.pula_id;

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
      select x.status_platnosci into v_teraz
        from public.wydarzenia_uczestnicy x
       where x.id = (v_el ->> 'rowId')::bigint and x.wydarzenie_id = p_wydarzenie_id
       for update;
      if not found then
        -- usunięty w czasie edycji (np. rezygnacja) – nie dodajemy go na nowo
        v_pominieci := v_pominieci || to_jsonb(coalesce(nullif(v_osoba, ''), 'uczestnik'));
        continue;
      end if;
      if v_przed is not null then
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
      insert into public.wydarzenia_uczestnicy (wydarzenie_id, klient_id, imie, nazwisko, email, status_platnosci, kolejnosc, zrodlo)
      values (p_wydarzenie_id, v_klient, coalesce(trim(v_el ->> 'imie'), ''), coalesce(trim(v_el ->> 'nazwisko'), ''),
              nullif(trim(coalesce(v_el ->> 'email', '')), ''), v_status, v_i, 'admin')
      returning id into v_row;
      v_nowe := v_nowe || v_row;
    end if;
  end loop;

  -- osoby zapisane w tym czasie online (nie było ich w formularzu) – na końcu listy
  update public.wydarzenia_uczestnicy x
     set kolejnosc = v_i + r.nr
    from (select y.id, row_number() over (order by y.kolejnosc, y.id)::integer as nr
            from public.wydarzenia_uczestnicy y
           where y.wydarzenie_id = p_wydarzenie_id
             and y.id not in (select (e ->> 'rowId')::bigint from jsonb_array_elements(v_lista) e
                               where coalesce(e ->> 'rowId', '') ~ '^\d{1,18}$')
             and y.id not in (select (e #>> '{}')::bigint from jsonb_array_elements(v_znane) e
                               where (e #>> '{}') ~ '^\d{1,18}$')
             and y.id <> all (v_nowe)) r
   where x.id = r.id;

  return jsonb_build_object('ok', true, 'liczba', v_i, 'konflikty', v_konflikty, 'pominieci', v_pominieci);
end;
$function$;
