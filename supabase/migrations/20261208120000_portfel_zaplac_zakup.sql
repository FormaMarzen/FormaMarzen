-- Ochrona danych klientów, etap 3d (05.12.2026): zakupy opłacane portfelem przez funkcję w bazie.
-- Dotąd telefon klubowicza sam wpisywał w profilu nowy stan portfela (sklep, odzież klubowa, wpisowe do wyzwania
-- redukcji) – liczył go ze swojej kopii i mógł nadpisać nowsze zmiany albo wpisać dowolną kwotę. Teraz:
--  * strona zakłada zamówienie jak dotąd, a funkcja pobiera opłatę,
--  * cenę bierze baza: sklep – ceny produktów z zamówienia, odzież – cena kampanii, wyzwanie – wpisowe edycji,
--  * blokuje profil na czas zmiany, nie pozwala zejść poniżej zera (brak środków – zamówienie czeka na płatność),
--  * każde zamówienie można opłacić z portfela tylko raz (znacznik portfel_pobrano_at), wyzwanie – raz na edycję,
--  * zapisuje operację w historii (transakcje), bonus schodzi pierwszy jak dotąd (wyzwalacz portfela).
-- Swój profil; wpisowe za kogoś innego – tylko trener albo administrator (jak dotąd w Analizie formy).
-- Zmiana robiona przez funkcję nie trafia do dziennika obserwacji (etap 3a).

alter table public.orders add column if not exists portfel_pobrano_at timestamptz;
alter table public.odziez_zamowienia add column if not exists portfel_pobrano_at timestamptz;

create or replace function public.portfel_zaplac_zakup(p_rodzaj text, p_id text, p_klient_id bigint default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_moj bigint;
  v_kid bigint;
  kl record;
  o record;
  z record;
  e record;
  v_uuid uuid;
  v_ed bigint;
  n_bez integer;
  v_kwota numeric;
  razem numeric;
  v_typ text;
  v_opis text;
begin
  if auth.uid() is null or v_email = '' then
    return jsonb_build_object('ok', false, 'powod', 'brak logowania');
  end if;
  if coalesce(p_rodzaj, '') not in ('sklep', 'odziez', 'redukcja') or coalesce(trim(p_id), '') = '' then
    return jsonb_build_object('ok', false, 'powod', 'brak danych');
  end if;

  select min(k.id) into v_moj from public.klienci k where lower(trim(k."E-mail")) = v_email;
  v_kid := coalesce(p_klient_id, v_moj);
  if v_kid is null then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;
  if v_kid is distinct from v_moj
     and not (p_rodzaj = 'redukcja' and (public.is_admin() or public.is_trener())) then
    return jsonb_build_object('ok', false, 'powod', 'brak uprawnień');
  end if;

  -- profil zablokowany do końca operacji (dwa zakupy naraz nie zejdą poniżej zera)
  select k.id, k."Portfel", k.portfel into kl from public.klienci k where k.id = v_kid for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;

  if p_rodzaj = 'sklep' then
    begin
      v_uuid := p_id::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'powod', 'brak danych');
    end;
    select * into o from public.orders where id = v_uuid for update;
    if not found or lower(trim(coalesce(o.customer_email, ''))) <> v_email then
      return jsonb_build_object('ok', false, 'powod', 'brak zamówienia');
    end if;
    if o.portfel_pobrano_at is not null then
      return jsonb_build_object('ok', false, 'powod', 'zamówienie już opłacone');
    end if;
    if o.payment_method <> 'Portfel' or o.created_at < now() - interval '1 hour' then
      return jsonb_build_object('ok', false, 'powod', 'zamówienia nie można opłacić portfelem');
    end if;
    select count(*) filter (where p.id is null or p.price is null),
           coalesce(sum(i.quantity * p.price), 0)
      into n_bez, v_kwota
      from public.order_items i
      left join public.products p on p.id = i.product_id
     where i.order_id = v_uuid and coalesce(i.quantity, 0) > 0;
    if n_bez > 0 then
      return jsonb_build_object('ok', false, 'powod', 'nieznany produkt w zamówieniu');
    end if;
    v_typ := 'sklep_portfel';
    v_opis := 'Zakup w sklepie klubowym z portfela: Zamówienie #' || left(v_uuid::text, 8);

  elsif p_rodzaj = 'odziez' then
    begin
      v_uuid := p_id::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'powod', 'brak danych');
    end;
    select * into z from public.odziez_zamowienia where id = v_uuid for update;
    if not found or z.klient_id is distinct from v_kid then
      return jsonb_build_object('ok', false, 'powod', 'brak zamówienia');
    end if;
    if z.portfel_pobrano_at is not null then
      return jsonb_build_object('ok', false, 'powod', 'zamówienie już opłacone');
    end if;
    select c.cena, c.status into e from public.odziez_kampanie c where c.id = z.kampania_id;
    if not found or coalesce(e.status, '') <> 'aktywny' or z.metoda_platnosci <> 'wallet'
       or z.created_at < now() - interval '1 hour' then
      return jsonb_build_object('ok', false, 'powod', 'zamówienia nie można opłacić portfelem');
    end if;
    v_kwota := coalesce(nullif(e.cena, 0), 110);
    v_typ := 'Zakup odzież';
    v_opis := 'Zamówienie koszulki klubowej - ' || coalesce(z.wariant, '') || ' (' || coalesce(z.rozmiar, '') || ')';

  else
    begin
      v_ed := p_id::bigint;
    exception when others then
      return jsonb_build_object('ok', false, 'powod', 'brak danych');
    end;
    select r.id, r.nazwa, r.wpisowe_kwota, r.status into e from public.klub_redukcja_edycje r where r.id = v_ed;
    if not found or coalesce(e.status, '') = 'zakonczone' then
      return jsonb_build_object('ok', false, 'powod', 'zapisy na to wyzwanie są zamknięte');
    end if;
    if exists (select 1 from public.klub_redukcja_uczestnicy u
                where u.edycja_id = v_ed and u.klient_id = v_kid and u.oplacone) then
      return jsonb_build_object('ok', false, 'powod', 'wpisowe już opłacone');
    end if;
    v_kwota := coalesce(nullif(e.wpisowe_kwota, 0), 30);
    v_typ := 'redukcja_fee_portfel';
    v_opis := 'Wpisowe: ' || coalesce(e.nazwa, 'Wyzwanie Redukcji') || ' (portfel)';
  end if;

  v_kwota := round(coalesce(v_kwota, 0), 2);
  if v_kwota <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'brak kwoty do zapłaty');
  end if;

  razem := coalesce(public.portfel_liczba(kl."Portfel"), kl.portfel, 0);
  if razem < v_kwota then
    -- brak środków: zamówienie czeka na inną płatność (jak zamówienie AutoPay)
    if p_rodzaj = 'sklep' then
      update public.orders set status = 'pending' where id = v_uuid;
    elsif p_rodzaj = 'odziez' then
      update public.odziez_zamowienia set status_platnosci = 'oczekuje', oplacone_at = null where id = v_uuid;
    end if;
    return jsonb_build_object('ok', false, 'powod', 'brak środków w portfelu', 'portfel', razem, 'kwota', v_kwota);
  end if;

  update public.klienci
     set portfel = round(razem - v_kwota, 2),
         "Portfel" = public.portfel_tekst(razem - v_kwota)
   where id = v_kid;

  insert into public.transakcje (klient_id, typ_operacji, kwota, opis)
  values (v_kid, v_typ, -v_kwota, v_opis);

  if p_rodzaj = 'sklep' then
    update public.orders
       set portfel_pobrano_at = now(), status = 'opłacone', total_amount = v_kwota
     where id = v_uuid;
  elsif p_rodzaj = 'odziez' then
    update public.odziez_zamowienia
       set portfel_pobrano_at = now(), status_platnosci = 'oplacone', oplacone_at = now(), kwota = v_kwota
     where id = v_uuid;
  else
    insert into public.klub_redukcja_uczestnicy
      (edycja_id, klient_id, oplacone, metoda_platnosci, brak_pomiaru_koncowego, pokaz_pomiary, punkty_calkowite)
    values (v_ed, v_kid, true, 'portfel', false, true, 0)
    on conflict (edycja_id, klient_id)
    do update set oplacone = true, metoda_platnosci = 'portfel';
  end if;

  return jsonb_build_object('ok', true, 'kwota', v_kwota,
    'portfel', (select k.portfel from public.klienci k where k.id = v_kid),
    'bonus', (select k.portfel_bonus from public.klienci k where k.id = v_kid));
end;
$$;
revoke all on function public.portfel_zaplac_zakup(text, text, bigint) from public, anon;
grant execute on function public.portfel_zaplac_zakup(text, text, bigint) to authenticated;
