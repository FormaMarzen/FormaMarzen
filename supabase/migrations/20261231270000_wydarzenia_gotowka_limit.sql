-- W7 (11.12.2026): rezerwacja „płacę gotówką” nie może blokować miejsc bez końca.
-- Decyzje właściciela: 3 dni na wpłatę (bez zmian), najwyżej 4 nieopłacone miejsca gotówką naraz u jednej osoby
-- (ona sama + osoby, które zapisała) w jednym wydarzeniu, a kto nie zapłacił gotówką w terminie, na to wydarzenie
-- zapisze się już tylko z płatnością online (albo dopisze go administrator).
--  * tabela wydarzenia_gotowka_przepadle – kto nie zapłacił gotówką w terminie (wpis robi wydarzenia_rezerwacje_wygas)
--  * wyzwalacz na wydarzenia_uczestnicy – przy nowej rezerwacji gotówką (klubowicz) sprawdza limit 4 i blokadę;
--    przy przekroczeniu cały zapis jest cofany, a klubowicz dostaje komunikat
--  * wiadomość na czacie po wygaśnięciu – „ponownie z płatnością online”

create table if not exists public.wydarzenia_gotowka_przepadle (
  id bigint generated always as identity primary key,
  wydarzenie_id bigint not null references public.wydarzenia(id) on delete cascade,
  klient_id bigint not null,
  utworzono_at timestamptz not null default now(),
  unique (wydarzenie_id, klient_id)
);
alter table public.wydarzenia_gotowka_przepadle enable row level security;
revoke all on table public.wydarzenia_gotowka_przepadle from public, anon, authenticated;
drop policy if exists wydarzenia_gotowka_przepadle_admin on public.wydarzenia_gotowka_przepadle;
create policy wydarzenia_gotowka_przepadle_admin on public.wydarzenia_gotowka_przepadle
  for select to authenticated using (public.is_admin());
grant select on table public.wydarzenia_gotowka_przepadle to authenticated;

create or replace function public.wydarzenie_gotowka_limit_sprawdz()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_platnik bigint;
  v_liczba integer;
begin
  -- tylko nowa rezerwacja gotówką (wstawienie albo zmiana sposobu na gotówkę), nieopłacona, z terminem
  if new.zrodlo is distinct from 'gotowka' or coalesce(new.wplacono, 0) <> 0
     or new.status_platnosci is distinct from 'nieoplacone' or new.rezerwacja_do is null then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.zrodlo is not distinct from 'gotowka' then
    return null;
  end if;
  -- administrator i serwer bez limitu
  if coalesce(auth.role(), '') = 'service_role' or public.is_admin() then
    return null;
  end if;
  v_platnik := coalesce(new.platnik_id, new.klient_id);
  if v_platnik is null then
    return null;
  end if;
  if exists (select 1 from public.wydarzenia_gotowka_przepadle g
              where g.wydarzenie_id = new.wydarzenie_id and g.klient_id = v_platnik) then
    raise exception 'Poprzednia rezerwacja gotówką na to wydarzenie nie została opłacona w terminie – teraz zapiszesz się tylko z płatnością online.'
      using errcode = '22023';
  end if;
  select count(*)::integer into v_liczba
    from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = new.wydarzenie_id
     and (x.klient_id = v_platnik or x.platnik_id = v_platnik)
     and x.zrodlo = 'gotowka' and coalesce(x.wplacono, 0) = 0 and x.status_platnosci = 'nieoplacone'
     and x.rezerwacja_do is not null and x.rezerwacja_do >= now();
  if v_liczba > 4 then
    raise exception 'Gotówką możesz zarezerwować najwyżej 4 miejsca naraz (Ty i Twoje osoby). Za większą grupę zapłać online albo najpierw wpłać gotówkę w klubie za już zarezerwowane miejsca.'
      using errcode = '22023';
  end if;
  return null;
end;
$$;
revoke all on function public.wydarzenie_gotowka_limit_sprawdz() from public, anon, authenticated;

drop trigger if exists wydarzenia_uczestnicy_gotowka_limit on public.wydarzenia_uczestnicy;
create trigger wydarzenia_uczestnicy_gotowka_limit
  after insert or update of zrodlo on public.wydarzenia_uczestnicy
  for each row execute function public.wydarzenie_gotowka_limit_sprawdz();

-- wygaśnięcie rezerwacji – jak w 20261231258000_wydarzenia_platnosc_po_rezerwacji.sql, plus wpis „przepadła gotówka”
-- i zmieniona wiadomość na czacie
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
  ), blokada as (
    -- W7: kto nie zapłacił gotówką w terminie – na to wydarzenie już tylko płatność online
    insert into public.wydarzenia_gotowka_przepadle (wydarzenie_id, klient_id)
    select distinct st.wydarzenie_id, st.odbiorca from stare st
     where st.zrodlo = 'gotowka' and st.odbiorca is not null
    on conflict (wydarzenie_id, klient_id) do nothing
    returning 1
  ), czat as (
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    select 5000, 'Forma Marzeń (System)', null, s.odbiorca, null,
           '⌛ Minął termin wpłaty gotówką za „' || coalesce(nullif(trim(e.tytul), ''), 'wydarzenie')
             || '” – zapis wygasł' || case when s.n > 1 then ' (' || s.n || ' os.), a miejsca wróciły do puli.'
                                         else ', a miejsce wróciło do puli.' end
             || ' Możesz zapisać się ponownie z płatnością online (obowiązuje cena z dnia nowego zapisu).',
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
