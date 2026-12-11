-- Wydarzenia: rezygnacja uczestnika – decyzje właściciela z 11.12.2026.
--  * Rezygnację zaznacza tylko administrator (przycisk „Rezygnacja” przy uczestniku, z potwierdzeniem).
--  * O zwrocie decyduje administrator: bez zwrotu / zwrot całej wpłaty / zwrot innej kwoty (najwyżej tyle, ile wpłacono).
--  * Uczestnik znika z listy, a jego miejsce wraca do puli (jak przy usunięciu z listy); gdy termin tej puli już minął,
--    miejsce od razu przechodzi do następnej puli (wydarzenia_pule_przenies). Umowa obozu – rozwiązana (wpłata) albo
--    wygasła, niepodpisany aneks – anulowany (istniejące wyzwalacze).
--  * Ślad: tabela wydarzenia_rezygnacje (kto, kiedy, ile wpłacił, ile do zwrotu, kiedy zwrócono) – lista „Rezygnacje”
--    w wydarzeniu u administratora, z przyciskiem „Zwrócone”.
--  * Wiadomość na czacie: do uczestnika, a przy dodatkowej osobie (bez konta) – do zapisującego, z informacją o zwrocie.
-- Uprawnienia: tabelę czyta tylko administrator; zmiany tylko przez funkcje poniżej.
-- Cofnięcie: supabase/rollback/20261231242000_wydarzenia_rezygnacja.sql

-- 1. Rezygnacje
create table if not exists public.wydarzenia_rezygnacje (
  id bigint generated always as identity primary key,
  wydarzenie_id bigint references public.wydarzenia (id) on delete set null,
  tytul text,
  uczestnik_id bigint,
  klient_id bigint references public.klienci (id) on delete set null,
  platnik_id bigint references public.klienci (id) on delete set null,
  imie text,
  nazwisko text,
  status_platnosci text,
  cena numeric(10, 2),
  wplacono numeric(10, 2) not null default 0,
  koszulka text,
  zwrot numeric(10, 2) not null default 0 check (zwrot >= 0),
  zwrot_at timestamptz,
  zwrot_przez text,
  utworzono_at timestamptz not null default now(),
  przez text,
  constraint wydarzenia_rezygnacje_zwrot_max check (zwrot <= wplacono)
);
create index if not exists wydarzenia_rezygnacje_wydarzenie on public.wydarzenia_rezygnacje (wydarzenie_id);
create index if not exists wydarzenia_rezygnacje_klient on public.wydarzenia_rezygnacje (klient_id);
create index if not exists wydarzenia_rezygnacje_platnik on public.wydarzenia_rezygnacje (platnik_id);

alter table public.wydarzenia_rezygnacje enable row level security;
revoke all on table public.wydarzenia_rezygnacje from anon, authenticated;
grant select on table public.wydarzenia_rezygnacje to authenticated;
drop policy if exists "wydarzenia_rezygnacje: administrator" on public.wydarzenia_rezygnacje;
create policy "wydarzenia_rezygnacje: administrator" on public.wydarzenia_rezygnacje
  for select to authenticated
  using (public.is_admin());

-- 2. Administrator: rezygnacja uczestnika (p_zwrot – kwota do zwrotu, 0 = bez zwrotu)
create or replace function public.wydarzenie_rezygnacja(p_uczestnik_id bigint, p_zwrot numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  v_wplacono numeric;
  v_zwrot numeric := round(coalesce(p_zwrot, 0), 2);
  v_osoba text;
  v_odbiorca bigint;
  v_tresc text;
  v_id bigint;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Rezygnację zaznacza tylko administrator.');
  end if;
  select x.*, e.tytul into u
    from public.wydarzenia_uczestnicy x join public.wydarzenia e on e.id = x.wydarzenie_id
   where x.id = p_uczestnik_id
     for update of x;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono uczestnika – odśwież stronę.');
  end if;
  v_wplacono := round(coalesce(u.wplacono, 0), 2);
  if v_zwrot < 0 then
    return jsonb_build_object('ok', false, 'powod', 'Kwota zwrotu nie może być ujemna.');
  end if;
  if v_zwrot > v_wplacono then
    return jsonb_build_object('ok', false, 'powod',
      'Zwrot nie może być większy niż wpłata (' || replace(to_char(v_wplacono, 'FM999999990.00'), '.', ',') || ' zł).');
  end if;

  insert into public.wydarzenia_rezygnacje (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                            status_platnosci, cena, wplacono, koszulka, zwrot, przez)
  values (u.wydarzenie_id, u.tytul, u.id, u.klient_id, u.platnik_id, u.imie, u.nazwisko, u.status_platnosci, u.cena,
          v_wplacono,
          case when coalesce(u.koszulka_rozmiar, '') <> ''
               then trim(u.koszulka_rozmiar || ' ' || coalesce(u.koszulka_typ, '')) end,
          v_zwrot, nullif(lower(coalesce(auth.jwt() ->> 'email', '')), ''))
  returning id into v_id;

  -- uczestnik znika z listy (umowa i aneks – wyzwalacze), miejsce wraca do puli
  delete from public.wydarzenia_uczestnicy x where x.id = u.id;
  if u.pula_id is not null then
    update public.wydarzenia_progi_cenowe p set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + 1 where p.id = u.pula_id;
  end if;
  perform public.wydarzenia_pule_przenies();

  -- wiadomość: uczestnik z kontem, a za dodatkową osobę – zapisujący
  v_osoba := trim(coalesce(u.imie, '') || ' ' || coalesce(u.nazwisko, ''));
  v_odbiorca := coalesce(u.klient_id, u.platnik_id);
  if v_odbiorca is not null then
    v_tresc := case when u.klient_id is not null
                    then 'Przyjęliśmy Twoją rezygnację z „' || coalesce(nullif(trim(u.tytul), ''), 'wydarzenia') || '”.'
                    else 'Przyjęliśmy rezygnację osoby „' || coalesce(nullif(v_osoba, ''), 'uczestnik') || '” z „'
                         || coalesce(nullif(trim(u.tytul), ''), 'wydarzenia') || '”.' end
               || case when v_zwrot > 0
                       then ' Zwrot: ' || replace(to_char(v_zwrot, 'FM999999990.00'), '.', ',') || ' zł – odbierzesz w klubie.'
                       when v_wplacono > 0
                       then ' Wpłata nie podlega zwrotowi.'
                       else '' end;
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, v_odbiorca, null, v_tresc, false, false, '{}'::jsonb);
  end if;

  return jsonb_build_object('ok', true, 'id', v_id, 'wplacono', v_wplacono, 'zwrot', v_zwrot);
end;
$$;
revoke all on function public.wydarzenie_rezygnacja(bigint, numeric) from public, anon, authenticated;
grant execute on function public.wydarzenie_rezygnacja(bigint, numeric) to authenticated;

-- 3. Administrator: zwrot oddany („Zwrócone”)
create or replace function public.wydarzenie_rezygnacja_zwrot_oznacz(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.wydarzenia_rezygnacje;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Zwrot oznacza tylko administrator.');
  end if;
  select * into r from public.wydarzenia_rezygnacje x where x.id = p_id for update;
  if not found or coalesce(r.zwrot, 0) <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'Przy tej rezygnacji nie ma kwoty do zwrotu.');
  end if;
  if r.zwrot_at is not null then
    return jsonb_build_object('ok', false, 'powod', 'Zwrot jest już oznaczony.');
  end if;
  update public.wydarzenia_rezygnacje x
     set zwrot_at = now(), zwrot_przez = nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '')
   where x.id = r.id;
  return jsonb_build_object('ok', true, 'zwrot', r.zwrot);
end;
$$;
revoke all on function public.wydarzenie_rezygnacja_zwrot_oznacz(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_rezygnacja_zwrot_oznacz(bigint) to authenticated;
