-- Wydarzenia: prywatność strefy uczestnika i zamówień koszulek (przegląd właściciela 11.12.2026).
--  * Dotąd każdy zalogowany mógł odczytać wprost z bazy listę zamówień koszulek (imiona, nazwiska, e-maile) oraz link
--    do grupy WhatsApp, miejsce zbiórki, ekwipunek, plan wyjazdu i jego zdjęcia – także osoba niezapisana.
--  * Teraz te kolumny nie są do odczytu wprost (prawo SELECT tylko do pozostałych kolumn). Dane podaje funkcja
--    wydarzenia_strefa(): administrator – wszystko; uczestnik wydarzenia (na liście, nie sama rezerwacja czekająca
--    na wpłatę) – strefa uczestnika; każdy zalogowany – tylko własne zamówienie koszulki.
--  * Administrator zmienia „Opłacone / Do wpłaty” przy koszulce funkcją wydarzenie_koszulka_status (jedno zamówienie,
--    bez nadpisywania całej listy – wpłata z banku w tej samej chwili nie zginie).
--  * Zapis (INSERT/UPDATE/DELETE) bez zmian: tylko administrator (RLS). Webhook Autopay działa na kluczu serwera.
-- UWAGA na przyszłość: nowa kolumna w tabeli wydarzenia nie jest sama z siebie do odczytu – migracja, która ją dodaje,
-- musi dodać też „grant select (kolumna) on public.wydarzenia to authenticated” (chyba że ma być poufna).
-- Cofnięcie: supabase/rollback/20261231246000_wydarzenia_strefa_prywatnosc.sql

-- 1. Odczyt wprost: wszystkie kolumny poza poufnymi
do $$
declare
  v_kolumny text;
begin
  select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position)
    into v_kolumny
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'wydarzenia'
     and c.column_name not in ('koszulki_zamowienia', 'whatsapp_url', 'zbiorka', 'google_maps_url', 'ekwipunek',
                               'strefa_opis', 'plan_grafiki', 'plan_grafika_url');
  execute 'revoke select on table public.wydarzenia from authenticated';
  execute format('grant select (%s) on table public.wydarzenia to authenticated', v_kolumny);
end;
$$;

-- 2. Strefa uczestnika i zamówienia koszulek – kto co widzi
create or replace function public.wydarzenia_strefa()
returns table (
  wydarzenie_id bigint,
  uczestnik boolean,
  whatsapp_url text,
  zbiorka text,
  google_maps_url text,
  ekwipunek text,
  strefa_opis text,
  plan_grafiki jsonb,
  plan_grafika_url text,
  koszulki_zamowienia jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin boolean := public.is_admin();
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
begin
  if auth.uid() is null then
    return;
  end if;
  return query
  with moje as (
    select k.id from public.klienci k where k.id in (select public.moje_id_klienta())
  ), w as (
    select e.*,
           (v_admin or exists (
              select 1 from public.wydarzenia_uczestnicy u
               where u.wydarzenie_id = e.id and u.klient_id in (select m.id from moje m)
                 and not (u.rezerwacja_do is not null and coalesce(u.status_platnosci, 'nieoplacone') = 'nieoplacone')
           )) as jest_uczestnikiem,
           case when jsonb_typeof(e.koszulki_zamowienia) = 'array' then e.koszulki_zamowienia else '[]'::jsonb end as zam
      from public.wydarzenia e
  )
  select w.id,
         w.jest_uczestnikiem,
         case when w.jest_uczestnikiem then w.whatsapp_url end,
         case when w.jest_uczestnikiem then w.zbiorka end,
         case when w.jest_uczestnikiem then w.google_maps_url end,
         case when w.jest_uczestnikiem then w.ekwipunek end,
         case when w.jest_uczestnikiem then w.strefa_opis end,
         case when w.jest_uczestnikiem then w.plan_grafiki end,
         case when w.jest_uczestnikiem then w.plan_grafika_url end,
         case when v_admin then w.zam
              else coalesce((
                select jsonb_agg(z)
                  from jsonb_array_elements(w.zam) z
                 where (z ->> 'id') in (select m.id::text from moje m)
                    or (v_email <> '' and lower(trim(coalesce(z ->> 'email', ''))) = v_email)
              ), '[]'::jsonb) end
    from w
   order by w.id;
end;
$$;
revoke all on function public.wydarzenia_strefa() from public, anon, authenticated;
grant execute on function public.wydarzenia_strefa() to authenticated;

-- 3. Administrator: „Opłacone / Do wpłaty” przy jednym zamówieniu koszulki
create or replace function public.wydarzenie_koszulka_status(p_wydarzenie_id bigint, p_id text, p_email text, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_zam jsonb;
  v_nowe jsonb;
  v_ile int;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Status koszulki zmienia tylko administrator.');
  end if;
  if p_status not in ('calosc', 'nieoplacone') then
    return jsonb_build_object('ok', false, 'powod', 'Nieprawidłowy status.');
  end if;
  select case when jsonb_typeof(e.koszulki_zamowienia) = 'array' then e.koszulki_zamowienia else '[]'::jsonb end
    into v_zam
    from public.wydarzenia e
   where e.id = p_wydarzenie_id
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono wydarzenia.');
  end if;
  -- zamówienie wskazane numerem klubowicza i e-mailem (jak w liście; brak – pusty tekst)
  select count(*) into v_ile
    from jsonb_array_elements(v_zam) z
   where coalesce(z ->> 'id', '') = coalesce(p_id, '')
     and lower(trim(coalesce(z ->> 'email', ''))) = lower(trim(coalesce(p_email, '')));
  if v_ile <> 1 then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono tego zamówienia – odśwież stronę.');
  end if;
  select jsonb_agg(case when coalesce(z ->> 'id', '') = coalesce(p_id, '')
                          and lower(trim(coalesce(z ->> 'email', ''))) = lower(trim(coalesce(p_email, '')))
                        then jsonb_set(z, '{status_platnosci}', to_jsonb(p_status)) else z end order by n)
    into v_nowe
    from jsonb_array_elements(v_zam) with ordinality as t(z, n);
  update public.wydarzenia e set koszulki_zamowienia = v_nowe where e.id = p_wydarzenie_id;
  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;
revoke all on function public.wydarzenie_koszulka_status(bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_koszulka_status(bigint, text, text, text) to authenticated;
