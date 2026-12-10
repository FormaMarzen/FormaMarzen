-- Cofnięcie migracji 20261231150000_wydarzenia_pule_przenoszenie.sql
-- Uwaga: miejsc już przeniesionych do następnych pul nie cofa (administrator może poprawić liczby w formularzu).

-- poprzednia wersja wygasania (z 20261231140000_wydarzenia_gotowka.sql)
create or replace function public.wydarzenia_rezerwacje_wygas()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_liczba integer;
begin
  with stare as (
    delete from public.wydarzenia_uczestnicy x
     where x.rezerwacja_do is not null and x.rezerwacja_do < now()
       and x.status_platnosci = 'nieoplacone' and x.wplacono = 0
    returning x.pula_id, x.klient_id, x.zrodlo, x.wydarzenie_id
  ), zwrot as (
    update public.wydarzenia_progi_cenowe p
       set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + s.n
      from (select pula_id, count(*)::integer as n from stare where pula_id is not null group by pula_id) s
     where p.id = s.pula_id
    returning p.id
  ), czat as (
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    select 5000, 'Forma Marzeń (System)', null, s.klient_id, null,
           '⌛ Minął termin wpłaty gotówką za „' || coalesce(nullif(trim(e.tytul), ''), 'wydarzenie')
             || '” – zapis wygasł, a miejsce wróciło do puli. Możesz zapisać się ponownie (obowiązuje cena z dnia nowego zapisu).',
           false, false, '{}'::jsonb
      from stare s join public.wydarzenia e on e.id = s.wydarzenie_id
     where s.zrodlo = 'gotowka' and s.klient_id is not null
    returning 1
  )
  select count(*)::integer into v_liczba from stare;
  return v_liczba;
end;
$$;
revoke all on function public.wydarzenia_rezerwacje_wygas() from public, anon, authenticated;

-- poprzednia wersja rozliczenia (z 20261231120000_wydarzenia_zapis_online.sql)
create or replace function public.wydarzenie_zapis_rozlicz(p_order_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ap record;
  z jsonb;
  u record;
  v_id bigint;
  v_kwota numeric;
  v_wyd bigint;
  v_klient bigint;
  v_pula bigint;
  v_nadmiar boolean := false;
  v_odtworzono boolean := false;
  k record;
  wynik jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('ok', false, 'powod', 'tylko serwer');
  end if;
  select * into ap from public.autopay_transakcje a where a.order_id = p_order_id order by a.id limit 1 for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie ma takiej płatności');
  end if;
  if ap.type <> 'wydarzenie_zapis' then
    return jsonb_build_object('ok', false, 'powod', 'inny rodzaj płatności');
  end if;
  if ap.status = 'success' or exists (select 1 from public.transakcje t where t.klient_id = ap.user_id
                                         and t.opis like '%Zamówienie: ' || p_order_id || ')%') then
    return jsonb_build_object('ok', true, 'juz_rozliczona', true);
  end if;
  z := ap.gateway_response -> 'metadata' -> 'zapis';
  v_kwota := round(abs(coalesce(ap.amount, 0)), 2);
  v_wyd := nullif(z ->> 'wydarzenie_id', '')::bigint;
  v_klient := coalesce(nullif(z ->> 'klient_id', '')::bigint, ap.user_id);
  if z is null or v_wyd is null then
    return jsonb_build_object('ok', false, 'powod', 'brak danych zapisu w płatności');
  end if;

  -- jedno wydarzenie naraz (jak przy zapisie)
  perform 1 from public.wydarzenia e where e.id = v_wyd for update;
  select * into u from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = v_wyd and x.klient_id = v_klient for update;
  if found then
    v_id := u.id;
  else
    -- rezerwacja zdążyła wygasnąć: zapis wraca z ceną z chwili zapisu; miejsce z puli, a gdy go brak – nadmiar
    v_pula := nullif(z ->> 'pula_id', '')::bigint;
    if v_pula is not null then
      update public.wydarzenia_progi_cenowe p set liczba_miejsc = p.liczba_miejsc - 1
       where p.id = v_pula and coalesce(p.liczba_miejsc, 0) > 0;
      v_nadmiar := not found;
    end if;
    select kk."Imię" as imie, kk."Nazwisko" as nazwisko, kk."E-mail" as email into k from public.klienci kk where kk.id = v_klient;
    insert into public.wydarzenia_uczestnicy
      (wydarzenie_id, klient_id, imie, nazwisko, email, status_platnosci, cena, zadatek, cena_opis, zrodlo, kolejnosc,
       pula_id, rezerwacja_do, rabat_jednorazowy)
    values (v_wyd, v_klient, coalesce(trim(k.imie), ''), coalesce(trim(k.nazwisko), ''), nullif(trim(coalesce(k.email, '')), ''),
            'nieoplacone', nullif(z ->> 'cena', '')::numeric, nullif(z ->> 'zadatek', '')::numeric, z ->> 'cena_opis', 'online',
            coalesce((select max(y.kolejnosc) from public.wydarzenia_uczestnicy y where y.wydarzenie_id = v_wyd), 0) + 1,
            case when v_nadmiar then null else v_pula end, null, coalesce((z ->> 'rabat_jednorazowy')::boolean, false))
    returning id into v_id;
    v_odtworzono := true;
  end if;

  wynik := public.wydarzenie_wplata_zaksieguj(v_id, v_kwota, 'online');

  insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_autopay, kwota_portfel, kod_rabatowy, rabat_kwota)
  values (ap.user_id, 'wydarzenie_autopay', v_kwota,
          'Wpłata za wydarzenie: ' || coalesce(wynik ->> 'tytul', '') || ' – '
            || case when (z ->> 'rodzaj') = 'zadatek' then 'zadatek' else 'całość' end
            || ' (Opłacono online Autopay: ' || to_char(v_kwota, 'FM999999990.00') || ' PLN, Zamówienie: ' || p_order_id || ')',
          v_kwota, 0, null, 0);

  update public.autopay_transakcje a set status = 'success' where a.id = ap.id;
  return wynik || jsonb_build_object('odtworzono', v_odtworzono, 'nadmiar', v_nadmiar, 'kwota', v_kwota);
end;
$$;
revoke all on function public.wydarzenie_zapis_rozlicz(text) from public, anon, authenticated;
grant execute on function public.wydarzenie_zapis_rozlicz(text) to service_role;

drop function if exists public.wydarzenia_pule_przenies();
