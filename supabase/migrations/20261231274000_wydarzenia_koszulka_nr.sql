-- Wydarzenia: każde zamówienie koszulki ma własny numer „nr” (11.12.2026, poprawka nr 8).
-- Do tej pory zamówienie rozpoznawała para: numer klubowicza (id) + e-mail. Dwie koszulki tej samej osoby
-- (np. druga dopisana przez administratora) wyglądały więc tak samo:
--  * przełącznik „Opłacone / Do wpłaty” administratora odmawiał („Nie znaleziono tego zamówienia”),
--  * zapis formularza mógł pomylić, która z nich została opłacona w czasie edycji,
--  * jedna wpłata online za koszulkę oznaczała jako opłacone WSZYSTKIE koszulki tej osoby.
-- Teraz:
--  * każde zamówienie dostaje „nr” (tekst, losowy) – istniejące zamówienia też (punkt 0),
--  * wydarzenie_koszulka_status: nowy parametr p_nr – zmienia dokładnie to jedno zamówienie
--    (bez p_nr – jak dotąd, po numerze klubowicza i e-mailu),
--  * wydarzenie_koszulki_zapisz: zamówienia porównywane po „nr” (zamówienie bez numeru – jak dotąd),
--    zamówienia bez numeru dostają go przy zapisie,
--  * wydarzenie_koszulka_oplacona_online: jedna wpłata oznacza jedną koszulkę – ostatnią nieopłaconą tej osoby,
--  * wydarzenie_koszulka_zamow: klubowicz zmienia rozmiar swojej ostatniej nieopłaconej koszulki (pozostałe zostają);
--    odmowa „już opłacona” tylko wtedy, gdy nie ma żadnej nieopłaconej.
-- Cofnięcie: supabase/rollback/20261231274000_wydarzenia_koszulka_nr.sql

-- 0. Numer dla istniejących zamówień (dopisuje tylko pole „nr”, nic innego nie zmienia)
update public.wydarzenia e
   set koszulki_zamowienia = (
         select jsonb_agg(case when nullif(trim(coalesce(z ->> 'nr', '')), '') is null
                               then z || jsonb_build_object('nr', gen_random_uuid()::text) else z end order by n)
           from jsonb_array_elements(e.koszulki_zamowienia) with ordinality as t(z, n))
 where jsonb_typeof(e.koszulki_zamowienia) = 'array'
   and jsonb_array_length(e.koszulki_zamowienia) > 0
   and exists (select 1 from jsonb_array_elements(e.koszulki_zamowienia) z
                where nullif(trim(coalesce(z ->> 'nr', '')), '') is null);

-- 1. Przełącznik statusu administratora – po numerze zamówienia
drop function if exists public.wydarzenie_koszulka_status(bigint, text, text, text);

create or replace function public.wydarzenie_koszulka_status(p_wydarzenie_id bigint, p_id text, p_email text, p_status text, p_nr text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_zam jsonb;
  v_nowe jsonb;
  v_ile int;
  v_nr text := nullif(trim(coalesce(p_nr, '')), '');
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
  -- zamówienie wskazane numerem zamówienia; bez numeru – numerem klubowicza i e-mailem (jak dotąd)
  select count(*) into v_ile
    from jsonb_array_elements(v_zam) z
   where case when v_nr is not null then coalesce(z ->> 'nr', '') = v_nr
              else coalesce(z ->> 'id', '') = coalesce(p_id, '')
                   and lower(trim(coalesce(z ->> 'email', ''))) = lower(trim(coalesce(p_email, ''))) end;
  if v_ile <> 1 then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono tego zamówienia – odśwież stronę.');
  end if;
  select jsonb_agg(case when (case when v_nr is not null then coalesce(z ->> 'nr', '') = v_nr
                                   else coalesce(z ->> 'id', '') = coalesce(p_id, '')
                                        and lower(trim(coalesce(z ->> 'email', ''))) = lower(trim(coalesce(p_email, ''))) end)
                        then jsonb_set(z, '{status_platnosci}', to_jsonb(p_status)) else z end order by n)
    into v_nowe
    from jsonb_array_elements(v_zam) with ordinality as t(z, n);
  update public.wydarzenia e set koszulki_zamowienia = v_nowe where e.id = p_wydarzenie_id;
  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;

revoke all on function public.wydarzenie_koszulka_status(bigint, text, text, text, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_koszulka_status(bigint, text, text, text, text) to authenticated;

-- 2. Zapis listy z formularza administratora – porównanie po numerze zamówienia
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

  -- to samo zamówienie: ten sam „nr”; gdy któreś nie ma numeru – ten sam numer klubowicza i e-mail (jak dotąd)
  with
  lista as (
    select z, n, nullif(trim(coalesce(z ->> 'nr', '')), '') as nr,
           coalesce(z ->> 'id', '') || '|' || lower(trim(coalesce(z ->> 'email', ''))) as k
      from jsonb_array_elements(v_lista) with ordinality as t(z, n)
  ),
  pocz as (
    select z ->> 'status_platnosci' as st, nullif(trim(coalesce(z ->> 'nr', '')), '') as nr,
           coalesce(z ->> 'id', '') || '|' || lower(trim(coalesce(z ->> 'email', ''))) as k
      from jsonb_array_elements(v_pocz) z
  ),
  teraz as (
    select z, n, nullif(trim(coalesce(z ->> 'nr', '')), '') as nr,
           coalesce(z ->> 'id', '') || '|' || lower(trim(coalesce(z ->> 'email', ''))) as k
      from jsonb_array_elements(v_teraz) with ordinality as t(z, n)
  ),
  -- opłacone w czasie edycji: w bazie „calosc”, przy otwarciu nie, a administrator statusu nie zmieniał
  sprawdzone as (
    select l.z, l.n, l.nr,
           (exists (select 1 from teraz t
                     where ((t.nr is not null and l.nr is not null and t.nr = l.nr) or ((t.nr is null or l.nr is null) and t.k = l.k))
                       and t.z ->> 'status_platnosci' = 'calosc')
            and exists (select 1 from pocz p
                         where ((p.nr is not null and l.nr is not null and p.nr = l.nr) or ((p.nr is null or l.nr is null) and p.k = l.k))
                           and coalesce(p.st, 'nieoplacone') <> 'calosc'
                           and coalesce(p.st, 'nieoplacone') = coalesce(l.z ->> 'status_platnosci', 'nieoplacone'))) as oplacone
      from lista l
  ),
  poprawione as (
    select (case when s.oplacone then jsonb_set(s.z, '{status_platnosci}', '"calosc"'::jsonb) else s.z end)
             || jsonb_build_object('nr', coalesce(s.nr, gen_random_uuid()::text)) as z,
           case when s.oplacone then 1 else 0 end as zmiana,
           1 as grupa, s.n
      from sprawdzone s
  ),
  -- złożone w czasie edycji: w bazie są, przy otwarciu ich nie było, w formularzu też nie
  nowe as (
    select t.z || jsonb_build_object('nr', coalesce(t.nr, gen_random_uuid()::text)) as z, 0 as zmiana, 2 as grupa, t.n
      from teraz t
     where not exists (select 1 from pocz p
                        where (p.nr is not null and t.nr is not null and p.nr = t.nr) or ((p.nr is null or t.nr is null) and p.k = t.k))
       and not exists (select 1 from lista l
                        where (l.nr is not null and t.nr is not null and l.nr = t.nr) or ((l.nr is null or t.nr is null) and l.k = t.k))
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

-- 3. Wpłata online za koszulkę (serwer) – jedna wpłata = jedna koszulka (ostatnia nieopłacona tej osoby)
create or replace function public.wydarzenie_koszulka_oplacona_online(p_wydarzenie_id bigint, p_klient_id bigint, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_zam jsonb;
  v_nowe jsonb;
  v_cel bigint;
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
  select max(n) into v_cel
    from jsonb_array_elements(v_zam) with ordinality as t(z, n)
   where ((v_email <> '' and lower(trim(coalesce(z ->> 'email', ''))) = v_email)
          or (v_id is not null and coalesce(z ->> 'id', '') = v_id))
     and coalesce(z ->> 'status_platnosci', 'nieoplacone') <> 'calosc';
  if v_cel is null then
    return jsonb_build_object('ok', true, 'oznaczone', 0);
  end if;
  select jsonb_agg(case when n = v_cel then jsonb_set(z, '{status_platnosci}', '"calosc"'::jsonb) else z end order by n)
    into v_nowe
    from jsonb_array_elements(v_zam) with ordinality as t(z, n);
  update public.wydarzenia e set koszulki_zamowienia = v_nowe where e.id = p_wydarzenie_id;
  return jsonb_build_object('ok', true, 'oznaczone', 1, 'nr', v_nowe -> (v_cel::int - 1) ->> 'nr');
end;
$$;

revoke all on function public.wydarzenie_koszulka_oplacona_online(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_koszulka_oplacona_online(bigint, bigint, text) to service_role;

-- 4. Zamówienie klubowicza – zmiana rozmiaru ostatniej nieopłaconej koszulki albo nowe zamówienie z numerem
create or replace function public.wydarzenie_koszulka_zamow(p_wydarzenie_id bigint, p_rozmiar text, p_typ text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_klient record;
  v_w record;
  v_cena numeric;
  v_rozmiar text := trim(coalesce(p_rozmiar, ''));
  v_typ text := trim(coalesce(p_typ, ''));
  v_email text;
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_zamowienia jsonb;
  v_nowe jsonb;
  v_cel bigint;
  v_oplacone int;
  v_nr text;
  v_wpis jsonb;
begin
  select k.id, k."Imię" as imie, k."Nazwisko" as nazwisko, k."E-mail" as email
    into v_klient
    from public.klienci k
   where k.id in (select public.moje_id_klienta())
   order by k.id
   limit 1;
  if v_klient.id is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono Twojego profilu klubowicza.');
  end if;
  v_email := lower(trim(coalesce(v_klient.email, '')));

  -- koszulkę do wyjazdu zamawia tylko uczestnik (na liście, nie sama rezerwacja czekająca na wpłatę)
  if not exists (
    select 1 from public.wydarzenia_uczestnicy u
     where u.wydarzenie_id = p_wydarzenie_id and u.klient_id = v_klient.id
       and not (u.rezerwacja_do is not null and coalesce(u.status_platnosci, 'nieoplacone') = 'nieoplacone')
  ) then
    return jsonb_build_object('ok', false, 'powod', 'Koszulkę do wyjazdu zamawiają tylko uczestnicy wyjazdu.');
  end if;

  if char_length(v_rozmiar) not between 1 and 10 or char_length(v_typ) not between 1 and 20 then
    return jsonb_build_object('ok', false, 'powod', 'Wybierz rozmiar i rodzaj koszulki.');
  end if;

  select w.id, w.pokaz_koszulki, w.koszulki_cena, w.koszulki_termin, w.koszulki_zamowienia
    into v_w
    from public.wydarzenia w
   where w.id = p_wydarzenie_id
   for update;
  if v_w.id is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono wydarzenia.');
  end if;
  if not coalesce(v_w.pokaz_koszulki, false) then
    return jsonb_build_object('ok', false, 'powod', 'Zamawianie koszulek do tego wydarzenia jest wyłączone.');
  end if;
  if v_w.koszulki_termin is not null and v_w.koszulki_termin < v_dzis then
    return jsonb_build_object('ok', false, 'powod', 'Zapisy na koszulki do tego wydarzenia zostały już zakończone.');
  end if;
  v_cena := public.portfel_liczba(v_w.koszulki_cena);
  if v_cena is null or v_cena <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'Nie podano prawidłowej ceny koszulki.');
  end if;

  v_zamowienia := case when jsonb_typeof(v_w.koszulki_zamowienia) = 'array' then v_w.koszulki_zamowienia else '[]'::jsonb end;

  -- moje zamówienia: ostatnie nieopłacone i liczba opłaconych
  select max(n) filter (where coalesce(z ->> 'status_platnosci', 'nieoplacone') <> 'calosc'),
         count(*) filter (where z ->> 'status_platnosci' = 'calosc')::int
    into v_cel, v_oplacone
    from jsonb_array_elements(v_zamowienia) with ordinality as t(z, n)
   where (v_email <> '' and lower(trim(coalesce(z ->> 'email', ''))) = v_email) or (z ->> 'id') = v_klient.id::text;

  -- opłaconego zamówienia nie nadpisujemy
  if v_cel is null and v_oplacone > 0 then
    return jsonb_build_object('ok', false, 'powod', 'Twoja koszulka jest już opłacona. Jeśli chcesz kolejną, napisz do klubu.');
  end if;

  v_nr := coalesce(case when v_cel is not null then nullif(trim(coalesce(v_zamowienia -> (v_cel::int - 1) ->> 'nr', '')), '') end,
                   gen_random_uuid()::text);
  v_wpis := jsonb_build_object(
    'id', v_klient.id,
    'imie', coalesce(v_klient.imie, ''),
    'nazwisko', coalesce(v_klient.nazwisko, ''),
    'email', coalesce(v_klient.email, ''),
    'rozmiar', v_rozmiar,
    'typ', v_typ,
    'status_platnosci', 'nieoplacone',
    'data_zamowienia', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'nr', v_nr
  );

  if v_cel is not null then
    select jsonb_agg(case when n = v_cel then z || v_wpis else z end order by n)
      into v_nowe
      from jsonb_array_elements(v_zamowienia) with ordinality as t(z, n);
  else
    v_nowe := v_zamowienia || jsonb_build_array(v_wpis);
  end if;

  update public.wydarzenia set koszulki_zamowienia = v_nowe where id = v_w.id;

  return jsonb_build_object('ok', true, 'kwota', v_cena, 'klient_id', v_klient.id, 'nr', v_nr);
end;
$$;

revoke all on function public.wydarzenie_koszulka_zamow(bigint, text, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_koszulka_zamow(bigint, text, text) to authenticated;
