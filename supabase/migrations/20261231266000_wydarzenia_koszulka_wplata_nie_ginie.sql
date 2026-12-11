-- W5: opłacona koszulka na wydarzenie nie „ginie”.
--  * Do tej pory serwer po płatności online (Autopay, typ koszulka_fee) czytał całą listę zamówień koszulek,
--    zmieniał status w pamięci i zapisywał całą listę z powrotem. Zamówienie albo inna wpłata z tej samej chwili
--    mogły zostać nadpisane. Podobnie formularz administratora zapisywał całą listę z chwili otwarcia.
--  * wydarzenie_koszulka_oplacona_online (tylko serwer): w bazie, z blokadą wiersza, oznacza „calosc” tylko
--    zamówienia tej osoby (e-mail albo numer klubowicza – jak dotąd w serwerze).
--  * wydarzenie_koszulki_zapisz (tylko administrator): lista z formularza, ale zamówienie opłacone w czasie edycji
--    zostaje opłacone (jeśli administrator nie zmienił jego statusu), a zamówienia złożone w tym czasie zostają dopisane.
--    Zamówienie to para: numer (id) + e-mail – jak w wydarzenie_koszulka_status.

-- 1. Wpłata online za koszulkę (serwer)
create or replace function public.wydarzenie_koszulka_oplacona_online(p_wydarzenie_id bigint, p_klient_id bigint, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_zam jsonb;
  v_nowe jsonb;
  v_ile int;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_id text := case when p_klient_id is null then null else p_klient_id::text end;
begin
  select case when jsonb_typeof(e.koszulki_zamowienia) = 'array' then e.koszulki_zamowienia else '[]'::jsonb end
    into v_zam
    from public.wydarzenia e
   where e.id = p_wydarzenie_id
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono wydarzenia.');
  end if;
  select count(*) into v_ile
    from jsonb_array_elements(v_zam) z
   where (v_email <> '' and lower(trim(coalesce(z ->> 'email', ''))) = v_email)
      or (v_id is not null and coalesce(z ->> 'id', '') = v_id);
  if v_ile = 0 then
    return jsonb_build_object('ok', true, 'oznaczone', 0);
  end if;
  select jsonb_agg(case when (v_email <> '' and lower(trim(coalesce(z ->> 'email', ''))) = v_email)
                          or (v_id is not null and coalesce(z ->> 'id', '') = v_id)
                        then jsonb_set(z, '{status_platnosci}', '"calosc"'::jsonb) else z end order by n)
    into v_nowe
    from jsonb_array_elements(v_zam) with ordinality as t(z, n);
  update public.wydarzenia e set koszulki_zamowienia = v_nowe where e.id = p_wydarzenie_id;
  return jsonb_build_object('ok', true, 'oznaczone', v_ile);
end;
$$;
revoke all on function public.wydarzenie_koszulka_oplacona_online(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_koszulka_oplacona_online(bigint, bigint, text) to service_role;

-- 2. Lista zamówień z formularza administratora
--    p_lista – lista z formularza, p_poczatkowa – lista z chwili otwarcia formularza.
create or replace function public.wydarzenie_koszulki_zapisz(p_wydarzenie_id bigint, p_lista jsonb, p_poczatkowa jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lista jsonb := case when jsonb_typeof(p_lista) = 'array' then p_lista else '[]'::jsonb end;
  v_pocz jsonb := case when jsonb_typeof(p_poczatkowa) = 'array' then p_poczatkowa else '[]'::jsonb end;
  v_teraz jsonb;
  v_wynik jsonb;
  v_oplacone int;
  v_dopisane int;
begin
  if not public.is_admin() then
    raise exception 'Listę zamówień koszulek zmienia tylko administrator.' using errcode = '42501';
  end if;
  select case when jsonb_typeof(e.koszulki_zamowienia) = 'array' then e.koszulki_zamowienia else '[]'::jsonb end
    into v_teraz
    from public.wydarzenia e
   where e.id = p_wydarzenie_id
     for update;
  if not found then
    raise exception 'Nie znaleziono wydarzenia.' using errcode = '22023';
  end if;

  with
  lista as (
    select z, n, coalesce(z ->> 'id', '') || '|' || lower(trim(coalesce(z ->> 'email', ''))) as k
      from jsonb_array_elements(v_lista) with ordinality as t(z, n)
  ),
  pocz as (
    select distinct on (k) k, z ->> 'status_platnosci' as st
      from (select z, coalesce(z ->> 'id', '') || '|' || lower(trim(coalesce(z ->> 'email', ''))) as k
              from jsonb_array_elements(v_pocz) z) x
  ),
  teraz as (
    select z, n, coalesce(z ->> 'id', '') || '|' || lower(trim(coalesce(z ->> 'email', ''))) as k
      from jsonb_array_elements(v_teraz) with ordinality as t(z, n)
  ),
  -- opłacone w czasie edycji: w bazie „calosc”, przy otwarciu nie, a administrator statusu nie zmieniał
  poprawione as (
    select case when exists (select 1 from teraz t where t.k = l.k and t.z ->> 'status_platnosci' = 'calosc')
                 and exists (select 1 from pocz p where p.k = l.k
                               and coalesce(p.st, 'nieoplacone') <> 'calosc'
                               and coalesce(p.st, 'nieoplacone') = coalesce(l.z ->> 'status_platnosci', 'nieoplacone'))
                then jsonb_set(l.z, '{status_platnosci}', '"calosc"'::jsonb) else l.z end as z,
           case when exists (select 1 from teraz t where t.k = l.k and t.z ->> 'status_platnosci' = 'calosc')
                 and exists (select 1 from pocz p where p.k = l.k
                               and coalesce(p.st, 'nieoplacone') <> 'calosc'
                               and coalesce(p.st, 'nieoplacone') = coalesce(l.z ->> 'status_platnosci', 'nieoplacone'))
                then 1 else 0 end as zmiana,
           1 as grupa, l.n
      from lista l
  ),
  -- złożone w czasie edycji: w bazie są, przy otwarciu ich nie było, w formularzu też nie
  nowe as (
    select t.z, 0 as zmiana, 2 as grupa, t.n
      from teraz t
     where not exists (select 1 from pocz p where p.k = t.k)
       and not exists (select 1 from lista l where l.k = t.k)
  ),
  razem as (
    select * from poprawione
    union all
    select * from nowe
  )
  select coalesce(jsonb_agg(r.z order by r.grupa, r.n), '[]'::jsonb),
         coalesce(sum(r.zmiana), 0)::int,
         count(*) filter (where r.grupa = 2)::int
    into v_wynik, v_oplacone, v_dopisane
    from razem r;

  update public.wydarzenia e set koszulki_zamowienia = v_wynik where e.id = p_wydarzenie_id;
  return jsonb_build_object('ok', true, 'oplacone_w_trakcie', v_oplacone, 'dopisane_w_trakcie', v_dopisane);
end;
$$;
revoke all on function public.wydarzenie_koszulki_zapisz(bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.wydarzenie_koszulki_zapisz(bigint, jsonb, jsonb) to authenticated;
