-- Wydarzenia, krok A (sprzątanie, 10.12.2026): usunięcie starej listy uczestników zapisanej w kolumnie
-- wydarzenia.uczestnicy (JSON). Od kroku 3 (20261231030000) uczestnicy są w tabeli wydarzenia_uczestnicy;
-- aplikacja i funkcje w bazie nie czytają ani nie zapisują już tej kolumny.
-- Zabezpieczenie: migracja przerywa się, jeśli ktoś ze starej listy nie ma swojego wiersza w nowej tabeli
-- (to samo imię i nazwisko w tym samym wydarzeniu).
-- Cofnięcie: supabase/rollback/20261231200000_wydarzenia_usun_stara_liste.sql (odtwarza kolumnę z nowej tabeli).

do $$
declare
  v_brak integer;
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'wydarzenia' and column_name = 'uczestnicy') then
    return;
  end if;
  execute $q$
    select count(*)::integer
      from public.wydarzenia w
     cross join lateral jsonb_array_elements(case when jsonb_typeof(w.uczestnicy) = 'array' then w.uczestnicy else '[]'::jsonb end) e
     where not exists (
       select 1 from public.wydarzenia_uczestnicy u
        where u.wydarzenie_id = w.id
          and lower(trim(coalesce(u.imie, ''))) = lower(trim(coalesce(e ->> 'imie', '')))
          and lower(trim(coalesce(u.nazwisko, ''))) = lower(trim(coalesce(e ->> 'nazwisko', ''))))
  $q$ into v_brak;
  if v_brak > 0 then
    raise exception 'Przerwano: % os. ze starej listy uczestników nie ma w tabeli wydarzenia_uczestnicy', v_brak;
  end if;
end;
$$;

alter table public.wydarzenia drop column if exists uczestnicy;
