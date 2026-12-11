-- Płatności online za sklep, odzież klubową i wpisowe do wyzwania redukcji (11.12.2026, K1b).
-- Dotąd serwer płatności przyjmował kwotę z telefonu i po wpłacie oznaczał zamówienie jako opłacone bez sprawdzenia,
-- czy wpłata pokrywa cenę (np. zamówienie za 500 zł opłacone wpłatą 1 zł) i czyje to zamówienie.
-- Teraz przed bankiem /api/autopay/init sprawdza w bazie (funkcja zakup_autopay_przygotuj):
--  * sklep – zamówienie AutoPay klubowicza (e-mail zamówienia = e-mail profilu), nieopłacone,
--            kwota = suma (ilość × cena produktu) – jak przy płatności portfelem,
--  * odzież – zamówienie z tym numerem płatności, na ten profil, AutoPay, czeka na płatność, kampania aktywna,
--             kwota = cena kampanii (pusta → 110 zł, jak na stronie),
--  * wyzwanie redukcji – edycja niezakończona, klubowicz zapisany i jeszcze nie opłacił,
--             kwota = wpisowe edycji (puste → 30 zł, jak na stronie); za kogoś innego – trener albo administrator.
-- Numery zamówienia / kampanii / edycji serwer bierze z odpowiedzi funkcji, nie z telefonu.
-- Profil: swój albo (administrator) dowolny.

create or replace function public.zakup_autopay_przygotuj(p_rodzaj text, p_id text, p_klient_id bigint, p_kwota numeric)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_uuid uuid;
  v_ed bigint;
  o record;
  z record;
  e record;
  n_bez integer;
  v_kwota numeric;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'powod', 'brak logowania');
  end if;
  if coalesce(p_rodzaj, '') not in ('sklep', 'odziez', 'redukcja') or coalesce(trim(p_id), '') = '' or p_klient_id is null then
    return jsonb_build_object('ok', false, 'powod', 'brak danych');
  end if;
  if not (public.is_admin()
          or p_klient_id in (select public.moje_id_klienta())
          or (p_rodzaj = 'redukcja' and public.is_trener())) then
    return jsonb_build_object('ok', false, 'powod', 'płatność dotyczy innego profilu');
  end if;
  select lower(trim(coalesce(k."E-mail", ''))) into v_email from public.klienci k where k.id = p_klient_id;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;

  if p_rodzaj = 'sklep' then
    begin
      v_uuid := p_id::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'powod', 'brak zamówienia');
    end;
    select * into o from public.orders where id = v_uuid;
    if not found or v_email = '' or lower(trim(coalesce(o.customer_email, ''))) <> v_email then
      return jsonb_build_object('ok', false, 'powod', 'brak zamówienia');
    end if;
    if coalesce(o.payment_method, '') <> 'AutoPay' or o.portfel_pobrano_at is not null
       or coalesce(o.status, '') not in ('pending', 'oczekuje') then
      return jsonb_build_object('ok', false, 'powod', 'zamówienie jest już opłacone albo nie czeka na płatność online');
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
    v_kwota := round(v_kwota, 2);
    if v_kwota <= 0 or p_kwota is null or round(p_kwota, 2) <> v_kwota then
      return jsonb_build_object('ok', false, 'powod', 'kwota nie zgadza się z zamówieniem (' || v_kwota || ' zł)');
    end if;
    return jsonb_build_object('ok', true, 'kwota', v_kwota, 'zamowienie_id', v_uuid::text);

  elsif p_rodzaj = 'odziez' then
    select * into z from public.odziez_zamowienia where autopay_order_id = p_id order by created_at desc limit 1;
    if not found or z.klient_id is distinct from p_klient_id then
      return jsonb_build_object('ok', false, 'powod', 'brak zamówienia');
    end if;
    if coalesce(z.metoda_platnosci, '') <> 'autopay' or coalesce(z.status_platnosci, '') <> 'oczekuje'
       or z.portfel_pobrano_at is not null then
      return jsonb_build_object('ok', false, 'powod', 'zamówienie jest już opłacone albo nie czeka na płatność online');
    end if;
    select c.id, c.cena, c.status into e from public.odziez_kampanie c where c.id = z.kampania_id;
    if not found or coalesce(e.status, '') <> 'aktywny' then
      return jsonb_build_object('ok', false, 'powod', 'zamówienia w tej kampanii są zamknięte');
    end if;
    v_kwota := round(coalesce(nullif(e.cena, 0), 110), 2);
    if p_kwota is null or round(p_kwota, 2) <> v_kwota then
      return jsonb_build_object('ok', false, 'powod', 'kwota nie zgadza się z ceną (' || v_kwota || ' zł)');
    end if;
    return jsonb_build_object('ok', true, 'kwota', v_kwota, 'zamowienie_id', z.id::text, 'kampania_id', e.id::text);

  else
    begin
      v_ed := p_id::bigint;
    exception when others then
      return jsonb_build_object('ok', false, 'powod', 'brak danych');
    end;
    select r.id, r.wpisowe_kwota, r.status into e from public.klub_redukcja_edycje r where r.id = v_ed;
    if not found or coalesce(e.status, '') = 'zakonczone' then
      return jsonb_build_object('ok', false, 'powod', 'zapisy na to wyzwanie są zamknięte');
    end if;
    if not exists (select 1 from public.klub_redukcja_uczestnicy u where u.edycja_id = v_ed and u.klient_id = p_klient_id) then
      return jsonb_build_object('ok', false, 'powod', 'brak zapisu na wyzwanie');
    end if;
    if exists (select 1 from public.klub_redukcja_uczestnicy u where u.edycja_id = v_ed and u.klient_id = p_klient_id and u.oplacone) then
      return jsonb_build_object('ok', false, 'powod', 'wpisowe już opłacone');
    end if;
    v_kwota := round(coalesce(nullif(e.wpisowe_kwota, 0), 30), 2);
    if p_kwota is null or round(p_kwota, 2) <> v_kwota then
      return jsonb_build_object('ok', false, 'powod', 'kwota nie zgadza się z wpisowym (' || v_kwota || ' zł)');
    end if;
    return jsonb_build_object('ok', true, 'kwota', v_kwota, 'edycja_id', v_ed);
  end if;
end;
$$;
revoke all on function public.zakup_autopay_przygotuj(text, text, bigint, numeric) from public, anon, authenticated;
grant execute on function public.zakup_autopay_przygotuj(text, text, bigint, numeric) to authenticated;
