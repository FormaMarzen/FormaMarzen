-- Wydarzenia: koszulkę do wyjazdu zamawia tylko uczestnik wyjazdu, 10.12.2026
-- Decyzja właściciela: osoba, która nie jedzie, nie zamawia koszulki wyjazdowej (koszulki obozowe nie są łączone z Odzieżą).
--  * wydarzenie_koszulka_zamow – jak w 20261231090000_wydarzenia_zapis_admin.sql, plus sprawdzenie, że zamawiający jest
--    na liście uczestników tego wydarzenia (rezerwacja czekająca na wpłatę się nie liczy); uprawnienia bez zmian.
--  * zamówienia dodane przez administratora w formularzu – bez zmian.
-- Cofnięcie: supabase/rollback/20261231180000_wydarzenia_koszulka_tylko_uczestnicy.sql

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

  -- Opłaconego zamówienia nie nadpisujemy
  if exists (
    select 1 from jsonb_array_elements(v_zamowienia) z
     where ((v_email <> '' and lower(trim(coalesce(z ->> 'email', ''))) = v_email) or (z ->> 'id') = v_klient.id::text)
       and z ->> 'status_platnosci' = 'calosc'
  ) then
    return jsonb_build_object('ok', false, 'powod', 'Twoja koszulka jest już opłacona. Jeśli chcesz kolejną, napisz do klubu.');
  end if;

  select coalesce(jsonb_agg(z), '[]'::jsonb) into v_nowe
    from jsonb_array_elements(v_zamowienia) z
   where not ((v_email <> '' and lower(trim(coalesce(z ->> 'email', ''))) = v_email) or (z ->> 'id') = v_klient.id::text);

  v_nowe := v_nowe || jsonb_build_array(jsonb_build_object(
    'id', v_klient.id,
    'imie', coalesce(v_klient.imie, ''),
    'nazwisko', coalesce(v_klient.nazwisko, ''),
    'email', coalesce(v_klient.email, ''),
    'rozmiar', v_rozmiar,
    'typ', v_typ,
    'status_platnosci', 'nieoplacone',
    'data_zamowienia', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ));

  update public.wydarzenia set koszulki_zamowienia = v_nowe where id = v_w.id;

  return jsonb_build_object('ok', true, 'kwota', v_cena, 'klient_id', v_klient.id);
end;
$$;


revoke all on function public.wydarzenie_koszulka_zamow(bigint, text, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_koszulka_zamow(bigint, text, text) to authenticated;
