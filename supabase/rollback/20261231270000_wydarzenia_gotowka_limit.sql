-- Cofnięcie 20261231270000_wydarzenia_gotowka_limit.sql: bez limitu 4 miejsc gotówką i bez blokady po nieopłaconej
-- rezerwacji; wygaśnięcie rezerwacji jak w 20261231258000_wydarzenia_platnosc_po_rezerwacji.sql
drop trigger if exists wydarzenia_uczestnicy_gotowka_limit on public.wydarzenia_uczestnicy;
drop function if exists public.wydarzenie_gotowka_limit_sprawdz();
drop table if exists public.wydarzenia_gotowka_przepadle;

create or replace function public.wydarzenia_rezerwacje_wygas()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_liczba integer;
begin
  -- W2 (11.12.2026): zapis z płatnością online rozpoczętą i jeszcze nierozliczoną – rezerwacja trwa do 30 minut
  -- od startu płatności (bank zdąży potwierdzić wpłatę, umowa i miejsce zostają)
  update public.wydarzenia_uczestnicy x
     set rezerwacja_do = p.do_kiedy
    from (select (o ->> 'uczestnik_id')::bigint as uczestnik_id, max(a.created_at) + interval '30 minutes' as do_kiedy
            from public.autopay_transakcje a
           cross join lateral jsonb_array_elements(
                   case when jsonb_typeof(a.gateway_response -> 'metadata' -> 'zapis' -> 'osoby') = 'array'
                        then a.gateway_response -> 'metadata' -> 'zapis' -> 'osoby'
                        else jsonb_build_array(coalesce(a.gateway_response -> 'metadata' -> 'zapis', '{}'::jsonb)) end) o
           where a.type = 'wydarzenie_zapis' and a.status = 'pending'
             and a.created_at > now() - interval '30 minutes'
             and (o ->> 'uczestnik_id') ~ '^[0-9]+$'
           group by 1) p
   where x.id = p.uczestnik_id
     and x.rezerwacja_do is not null and x.rezerwacja_do < p.do_kiedy
     and x.status_platnosci = 'nieoplacone' and x.wplacono = 0 and x.zrodlo = 'online';

  with stare as (
    delete from public.wydarzenia_uczestnicy x
     where x.rezerwacja_do is not null and x.rezerwacja_do < now()
       and x.status_platnosci = 'nieoplacone' and x.wplacono = 0
    returning x.pula_id, coalesce(x.klient_id, x.platnik_id) as odbiorca, x.zrodlo, x.wydarzenie_id
  ), zwrot as (
    update public.wydarzenia_progi_cenowe p
       set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + s.n
      from (select pula_id, count(*)::integer as n from stare where pula_id is not null group by pula_id) s
     where p.id = s.pula_id
    returning p.id
  ), czat as (
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    select 5000, 'Forma Marzeń (System)', null, s.odbiorca, null,
           '⌛ Minął termin wpłaty gotówką za „' || coalesce(nullif(trim(e.tytul), ''), 'wydarzenie')
             || '” – zapis wygasł' || case when s.n > 1 then ' (' || s.n || ' os.), a miejsca wróciły do puli.'
                                         else ', a miejsce wróciło do puli.' end
             || ' Możesz zapisać się ponownie (obowiązuje cena z dnia nowego zapisu).',
           false, false, '{}'::jsonb
      from (select st.wydarzenie_id, st.odbiorca, count(*)::integer as n from stare st
             where st.zrodlo = 'gotowka' and st.odbiorca is not null group by st.wydarzenie_id, st.odbiorca) s
      join public.wydarzenia e on e.id = s.wydarzenie_id
    returning 1
  )
  select count(*)::integer into v_liczba from stare;
  -- niesprzedane miejsca pul po terminie (także te, które właśnie wróciły) – do następnej puli
  perform public.wydarzenia_pule_przenies();
  return v_liczba;
end;
$$;
revoke all on function public.wydarzenia_rezerwacje_wygas() from public, anon, authenticated;
