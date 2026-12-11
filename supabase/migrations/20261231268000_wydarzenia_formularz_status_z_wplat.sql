-- Formularz (11.12.2026): formularz wydarzenia nie zmienia statusu wpłaty osoby z ceną.
-- Dotąd administrator mógł w formularzu przełączyć „Oczekuje / Zadatek / Całość” – wyzwalacz ustawiał wtedy kwotę
-- „wpłacono” bez zapisu w transakcjach i bez wiadomości dla klubowicza (np. 1000 zł „z niczego” albo zniknięcie wpłaty).
-- Teraz wydarzenie_uczestnicy_zapisz przy osobie z ceną zostawia status z bazy; wpłaty zmienia się przyciskami na liście
-- uczestników (💵 gotówka, ↩️ cofnięcie – z kwotą, transakcją i wiadomością). Próba zmiany wraca w „bez_zmiany_statusu”.
-- Osoba bez ceny (wpis ręczny) – status jak dotąd (sam status, bez kwoty).
-- Reszta funkcji jak w 20261231262000_wydarzenia_formularz_nie_usuwa_wplat.sql.
-- Cofnięcie: supabase/rollback/20261231268000_wydarzenia_formularz_status_z_wplat.sql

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
      insert into public.wydarzenia_uczestnicy (wydarzenie_id, klient_id, imie, nazwisko, email, status_platnosci, kolejnosc, zrodlo)
      values (p_wydarzenie_id, v_klient, coalesce(trim(v_el ->> 'imie'), ''), coalesce(trim(v_el ->> 'nazwisko'), ''),
              nullif(trim(coalesce(v_el ->> 'email', '')), ''), v_status, v_i, 'admin')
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
                            'zostawieni', v_zostawieni, 'bez_zmiany_statusu', v_bez_zmiany);
end;
$function$;
