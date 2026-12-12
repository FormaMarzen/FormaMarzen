-- Karta rozliczenia obozu (VAT marża) – zakładka „Obozy / wydarzenia” w Transakcjach (tylko administrator)
--
-- 1. wydarzenia_ksiega – każda wpłata i każdy zwrot przypisany do konkretnego turnusu.
--    Wiersze dopisują wyzwalacze (żadna istniejąca funkcja płatności się nie zmienia):
--    • zmiana wplacono / wplacono_online / wplacono_gotowka u uczestnika (online, gotówka, cofnięcie, zwrot nadpłaty),
--    • płatność online po rezygnacji (nowy wiersz w wydarzenia_rezygnacje),
--    • „Zwrócone” przy rezygnacji i przy umowie bez podpisu.
--    Administrator dopisuje numer paragonu, a dla wpisów przeniesionych także datę i formę płatności.
--    Ręcznie dodaje wpłatę, zwrot albo korektę (np. gotówka przyjęta poza aplikacją, przelew) – zawsze z opisem.
-- 2. wydarzenia_koszty – faktury pomniejszające marżę (hotel, wyżywienie, transport, ubezpieczenie, inne; nr KSeF).
-- 3. wydarzenia_raporty_kasy – raporty z kasy fiskalnej dotyczące turnusu.
-- 4. wydarzenia_rozliczenia – miejsce turnusu i uwagi do karty.

-- 1. Księga wpłat i zwrotów -------------------------------------------------------------------------------
create table if not exists public.wydarzenia_ksiega (
  id bigint generated always as identity primary key,
  wydarzenie_id bigint not null,
  tytul text,
  uczestnik_id bigint,
  klient_id bigint,
  platnik_id bigint,
  imie text,
  nazwisko text,
  rodzaj text not null check (rodzaj in ('wplata', 'zwrot', 'korekta')),
  forma text not null check (forma in ('online', 'gotowka', 'przelew', 'karta', 'inna', 'przeniesione')),
  kwota numeric(10, 2) not null check (kwota <> 0),
  data timestamptz,
  opis text,
  paragon_nr text,
  zrodlo text not null default 'automat' check (zrodlo in ('automat', 'admin', 'przeniesienie')),
  utworzono_at timestamptz not null default now(),
  przez text
);
create index if not exists wydarzenia_ksiega_wydarzenie on public.wydarzenia_ksiega (wydarzenie_id, data);
create index if not exists wydarzenia_ksiega_uczestnik on public.wydarzenia_ksiega (uczestnik_id);

alter table public.wydarzenia_ksiega enable row level security;
revoke all on table public.wydarzenia_ksiega from anon, authenticated;
grant select, insert, update, delete on table public.wydarzenia_ksiega to authenticated;
drop policy if exists "wydarzenia_ksiega: administrator" on public.wydarzenia_ksiega;
create policy "wydarzenia_ksiega: administrator" on public.wydarzenia_ksiega
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Strażnik: kwot dopisanych automatycznie nie da się zmienić ani usunąć – tylko paragon, opis,
-- a przy wpisach przeniesionych (bez daty) także data i forma. Korekty administratora – w całości.
create or replace function public.wydarzenia_ksiega_straznik()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- wyzwalacze księgi (funkcje security definer) działają jako właściciel – bez ograniczeń
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;
  if tg_op = 'INSERT' then
    if new.zrodlo <> 'admin' then
      raise exception 'Wpis dodany ręcznie musi mieć źródło „admin”.';
    end if;
    if coalesce(trim(new.opis), '') = '' then
      raise exception 'Podaj opis wpisu (np. „wpłata gotówką poza aplikacją”, „pomyłka – …”).';
    end if;
    new.przez := nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '');
    new.utworzono_at := now();
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.zrodlo <> 'admin' then
      raise exception 'Wpisu dodanego automatycznie nie można usunąć – dodaj korektę.';
    end if;
    return old;
  end if;
  -- UPDATE
  if new.zrodlo is distinct from old.zrodlo or new.id is distinct from old.id
     or new.utworzono_at is distinct from old.utworzono_at or new.przez is distinct from old.przez then
    raise exception 'Tych pól nie można zmienić.';
  end if;
  if old.zrodlo <> 'admin' then
    if new.kwota is distinct from old.kwota or new.rodzaj is distinct from old.rodzaj
       or new.wydarzenie_id is distinct from old.wydarzenie_id or new.uczestnik_id is distinct from old.uczestnik_id
       or new.klient_id is distinct from old.klient_id or new.platnik_id is distinct from old.platnik_id
       or new.imie is distinct from old.imie or new.nazwisko is distinct from old.nazwisko
       or new.tytul is distinct from old.tytul then
      raise exception 'W automatycznym wpisie można zmienić tylko numer paragonu i opis.';
    end if;
    if old.zrodlo <> 'przeniesienie'
       and (new.data is distinct from old.data or new.forma is distinct from old.forma) then
      raise exception 'Datę i formę płatności można uzupełnić tylko we wpisach przeniesionych.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists wydarzenia_ksiega_straznik_trg on public.wydarzenia_ksiega;
create trigger wydarzenia_ksiega_straznik_trg
  before insert or update or delete on public.wydarzenia_ksiega
  for each row execute function public.wydarzenia_ksiega_straznik();

-- 1a. Zmiana wpłat uczestnika
create or replace function public.wydarzenia_ksiega_uczestnicy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tytul text;
  v_kto text := nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '');
  o_wpl numeric := 0;
  o_onl numeric := 0;
  o_got numeric := 0;
  o_zwr numeric := 0;
  d_wpl numeric;
  d_onl numeric;
  d_got numeric;
  d_inne numeric;
  d_zwr numeric;
  v_rodzaj text;
  v_opis text;
begin
  if tg_op = 'UPDATE' then
    o_wpl := coalesce(old.wplacono, 0);
    o_onl := coalesce(old.wplacono_online, 0);
    o_got := coalesce(old.wplacono_gotowka, 0);
    o_zwr := coalesce(old.nadplata_zwrocono, 0);
  end if;
  d_wpl := round(coalesce(new.wplacono, 0) - o_wpl, 2);
  d_onl := round(coalesce(new.wplacono_online, 0) - o_onl, 2);
  d_got := round(coalesce(new.wplacono_gotowka, 0) - o_got, 2);
  d_zwr := round(coalesce(new.nadplata_zwrocono, 0) - o_zwr, 2);
  if d_wpl = 0 and d_onl = 0 and d_got = 0 then
    return new;
  end if;
  select e.tytul into v_tytul from public.wydarzenia e where e.id = new.wydarzenie_id;

  -- zwrot nadpłaty: jeden wpis „zwrot” (oddany w klubie)
  if d_zwr > 0 and d_wpl < 0 then
    insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                          rodzaj, forma, kwota, data, opis, zrodlo, przez)
    values (new.wydarzenie_id, v_tytul, new.id, new.klient_id, new.platnik_id, new.imie, new.nazwisko,
            'zwrot', 'gotowka', -least(d_zwr, -d_wpl), now(), 'Zwrot nadpłaty', 'automat', v_kto);
    return new;
  end if;

  -- wpis przeniesiony ze starej listy (brak daty i formy – do uzupełnienia przez administratora)
  if tg_op = 'INSERT' and new.zrodlo = 'przeniesione' then
    insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                          rodzaj, forma, kwota, data, opis, zrodlo, przez)
    values (new.wydarzenie_id, v_tytul, new.id, new.klient_id, new.platnik_id, new.imie, new.nazwisko,
            'wplata', 'przeniesione', d_wpl, null, 'Wpłata przeniesiona ze starej listy uczestników', 'przeniesienie', v_kto);
    return new;
  end if;

  d_inne := round(d_wpl - d_onl - d_got, 2);
  -- cofnięcie wpłaty (pomyłka) albo inne zmniejszenie
  v_rodzaj := case when d_wpl < 0 then 'korekta' else 'wplata' end;
  v_opis := case when d_wpl < 0 then 'Cofnięcie wpłaty (pomyłka)' else null end;

  if d_onl <> 0 then
    insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                          rodzaj, forma, kwota, data, opis, zrodlo, przez)
    values (new.wydarzenie_id, v_tytul, new.id, new.klient_id, new.platnik_id, new.imie, new.nazwisko,
            case when d_onl < 0 then 'korekta' else 'wplata' end, 'online', d_onl, now(),
            coalesce(v_opis, 'Wpłata online (Autopay)'), 'automat', v_kto);
  end if;
  if d_got <> 0 then
    insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                          rodzaj, forma, kwota, data, opis, zrodlo, przez)
    values (new.wydarzenie_id, v_tytul, new.id, new.klient_id, new.platnik_id, new.imie, new.nazwisko,
            case when d_got < 0 then 'korekta' else 'wplata' end, 'gotowka', d_got, now(),
            coalesce(v_opis, 'Wpłata gotówką w klubie'), 'automat', v_kto);
  end if;
  if d_inne <> 0 then
    insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                          rodzaj, forma, kwota, data, opis, zrodlo, przez)
    values (new.wydarzenie_id, v_tytul, new.id, new.klient_id, new.platnik_id, new.imie, new.nazwisko,
            case when d_inne < 0 then 'korekta' else v_rodzaj end, 'inna', d_inne, now(),
            coalesce(v_opis, 'Wpłata (inna forma)'), 'automat', v_kto);
  end if;
  return new;
end;
$$;
revoke all on function public.wydarzenia_ksiega_uczestnicy() from public, anon, authenticated;
drop trigger if exists wydarzenia_ksiega_uczestnicy_trg on public.wydarzenia_uczestnicy;
create trigger wydarzenia_ksiega_uczestnicy_trg
  after insert or update of wplacono, wplacono_online, wplacono_gotowka on public.wydarzenia_uczestnicy
  for each row execute function public.wydarzenia_ksiega_uczestnicy();

-- 1b. Rezygnacje: płatność online po rezygnacji (wpływ) i „Zwrócone” (wypływ)
create or replace function public.wydarzenia_ksiega_rezygnacje()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kto text := nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '');
begin
  if tg_op = 'INSERT' then
    if new.przez = 'płatność online po rezygnacji' and coalesce(new.wplacono, 0) > 0 then
      insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                            rodzaj, forma, kwota, data, opis, zrodlo, przez)
      values (new.wydarzenie_id, new.tytul, new.uczestnik_id, new.klient_id, new.platnik_id, new.imie, new.nazwisko,
              'wplata', 'online', new.wplacono, now(), 'Wpłata online po rezygnacji (do zwrotu)', 'automat', v_kto);
    end if;
    return new;
  end if;
  if old.zwrot_at is null and new.zwrot_at is not null and coalesce(new.zwrot, 0) > 0 then
    insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                          rodzaj, forma, kwota, data, opis, zrodlo, przez)
    values (new.wydarzenie_id, new.tytul, new.uczestnik_id, new.klient_id, new.platnik_id, new.imie, new.nazwisko,
            'zwrot', 'gotowka', -new.zwrot, new.zwrot_at, 'Zwrot przy rezygnacji', 'automat', v_kto);
  end if;
  return new;
end;
$$;
revoke all on function public.wydarzenia_ksiega_rezygnacje() from public, anon, authenticated;
drop trigger if exists wydarzenia_ksiega_rezygnacje_trg on public.wydarzenia_rezygnacje;
create trigger wydarzenia_ksiega_rezygnacje_trg
  after insert or update of zwrot_at on public.wydarzenia_rezygnacje
  for each row execute function public.wydarzenia_ksiega_rezygnacje();

-- 1c. Umowa bez podpisu w terminie: „Zwrócone”
create or replace function public.wydarzenia_ksiega_umowy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tytul text;
begin
  if old.zwrot_at is null and new.zwrot_at is not null and coalesce(new.do_zwrotu, 0) > 0 and new.wydarzenie_id is not null then
    select e.tytul into v_tytul from public.wydarzenia e where e.id = new.wydarzenie_id;
    insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                          rodzaj, forma, kwota, data, opis, zrodlo, przez)
    values (new.wydarzenie_id, v_tytul, new.uczestnik_id, new.klient_id, new.platnik_id,
            new.dane_uczestnika ->> 'imie', new.dane_uczestnika ->> 'nazwisko',
            'zwrot', 'gotowka', -new.do_zwrotu, new.zwrot_at, 'Zwrot – brak podpisu umowy w terminie',
            'automat', nullif(lower(coalesce(auth.jwt() ->> 'email', '')), ''));
  end if;
  return new;
end;
$$;
revoke all on function public.wydarzenia_ksiega_umowy() from public, anon, authenticated;
drop trigger if exists wydarzenia_ksiega_umowy_trg on public.wydarzenia_umowy;
create trigger wydarzenia_ksiega_umowy_trg
  after update of zwrot_at on public.wydarzenia_umowy
  for each row execute function public.wydarzenia_ksiega_umowy();

-- 1d. Uzupełnienie księgi o wpłaty sprzed jej powstania (raz; data i forma do uzupełnienia, gdy nieznane)
insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                      rodzaj, forma, kwota, data, opis, zrodlo)
select x.wydarzenie_id, e.tytul, x.id, x.klient_id, x.platnik_id, x.imie, x.nazwisko, 'wplata', c.forma, c.kwota,
       case when c.forma = 'przeniesione' then null else coalesce(x.calosc_data, x.zadatek_data) end,
       c.opis, case when c.forma = 'przeniesione' then 'przeniesienie' else 'automat' end
  from public.wydarzenia_uczestnicy x
  join public.wydarzenia e on e.id = x.wydarzenie_id
  cross join lateral (values
    ('online', round(least(greatest(x.wplacono_online, 0), greatest(x.wplacono, 0)), 2), 'Wpłata online (Autopay)'),
    ('gotowka', round(least(greatest(x.wplacono_gotowka, 0), greatest(x.wplacono, 0)), 2), 'Wpłata gotówką w klubie'),
    ('przeniesione', round(greatest(x.wplacono - greatest(x.wplacono_online, 0) - greatest(x.wplacono_gotowka, 0), 0), 2),
     'Wpłata sprzed karty rozliczenia – uzupełnij datę i formę')
  ) as c(forma, kwota, opis)
 where c.kwota > 0
   and not exists (select 1 from public.wydarzenia_ksiega k where k.uczestnik_id = x.id);

insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                      rodzaj, forma, kwota, data, opis, zrodlo)
select r.wydarzenie_id, r.tytul, r.uczestnik_id, r.klient_id, r.platnik_id, r.imie, r.nazwisko, 'wplata',
       case when r.przez = 'płatność online po rezygnacji' then 'online' else 'przeniesione' end, r.wplacono,
       case when r.przez = 'płatność online po rezygnacji' then r.utworzono_at else null end,
       case when r.przez = 'płatność online po rezygnacji' then 'Wpłata online po rezygnacji (do zwrotu)'
            else 'Wpłata osoby, która zrezygnowała – uzupełnij datę i formę' end,
       case when r.przez = 'płatność online po rezygnacji' then 'automat' else 'przeniesienie' end
  from public.wydarzenia_rezygnacje r
 where coalesce(r.wplacono, 0) > 0 and r.wydarzenie_id is not null
   and not exists (select 1 from public.wydarzenia_ksiega k where k.uczestnik_id = r.uczestnik_id and k.rodzaj = 'wplata');

insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                      rodzaj, forma, kwota, data, opis, zrodlo)
select r.wydarzenie_id, r.tytul, r.uczestnik_id, r.klient_id, r.platnik_id, r.imie, r.nazwisko, 'zwrot', 'gotowka',
       -r.zwrot, r.zwrot_at, 'Zwrot przy rezygnacji', 'automat'
  from public.wydarzenia_rezygnacje r
 where r.zwrot_at is not null and coalesce(r.zwrot, 0) > 0 and r.wydarzenie_id is not null;

insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                      rodzaj, forma, kwota, data, opis, zrodlo)
select m.wydarzenie_id, e.tytul, m.uczestnik_id, m.klient_id, m.platnik_id, m.dane_uczestnika ->> 'imie',
       m.dane_uczestnika ->> 'nazwisko', 'wplata', 'przeniesione', (m.szczegoly ->> 'wplacono')::numeric, null,
       'Wpłata osoby bez podpisu umowy – uzupełnij datę i formę', 'przeniesienie'
  from public.wydarzenia_umowy m
  join public.wydarzenia e on e.id = m.wydarzenie_id
 where coalesce((m.szczegoly ->> 'brak_podpisu')::boolean, false)
   and coalesce((m.szczegoly ->> 'wplacono')::numeric, 0) > 0;

insert into public.wydarzenia_ksiega (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                      rodzaj, forma, kwota, data, opis, zrodlo)
select m.wydarzenie_id, e.tytul, m.uczestnik_id, m.klient_id, m.platnik_id, m.dane_uczestnika ->> 'imie',
       m.dane_uczestnika ->> 'nazwisko', 'zwrot', 'gotowka', -m.do_zwrotu, m.zwrot_at,
       'Zwrot – brak podpisu umowy w terminie', 'automat'
  from public.wydarzenia_umowy m
  join public.wydarzenia e on e.id = m.wydarzenie_id
 where m.zwrot_at is not null and coalesce(m.do_zwrotu, 0) > 0;

-- 2. Koszty pomniejszające marżę ----------------------------------------------------------------------------
create table if not exists public.wydarzenia_koszty (
  id bigint generated always as identity primary key,
  wydarzenie_id bigint not null references public.wydarzenia (id) on delete restrict,
  rodzaj text not null check (rodzaj in ('hotel', 'wyzywienie', 'transport', 'ubezpieczenie', 'inne')),
  kontrahent text,
  nr_dokumentu text not null check (length(trim(nr_dokumentu)) > 0),
  ksef_nr text,
  data_wystawienia date not null,
  kwota numeric(10, 2) not null check (kwota > 0),
  opis text,
  utworzono_at timestamptz not null default now(),
  przez text default nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '')
);
create index if not exists wydarzenia_koszty_wydarzenie on public.wydarzenia_koszty (wydarzenie_id, data_wystawienia);
alter table public.wydarzenia_koszty enable row level security;
revoke all on table public.wydarzenia_koszty from anon, authenticated;
grant select, insert, update, delete on table public.wydarzenia_koszty to authenticated;
drop policy if exists "wydarzenia_koszty: administrator" on public.wydarzenia_koszty;
create policy "wydarzenia_koszty: administrator" on public.wydarzenia_koszty
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 3. Raporty z kasy fiskalnej --------------------------------------------------------------------------------
create table if not exists public.wydarzenia_raporty_kasy (
  id bigint generated always as identity primary key,
  wydarzenie_id bigint not null references public.wydarzenia (id) on delete restrict,
  data date not null,
  nr_raportu text not null check (length(trim(nr_raportu)) > 0),
  kwota numeric(10, 2) not null check (kwota >= 0),
  opis text,
  utworzono_at timestamptz not null default now(),
  przez text default nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '')
);
create index if not exists wydarzenia_raporty_kasy_wydarzenie on public.wydarzenia_raporty_kasy (wydarzenie_id, data);
alter table public.wydarzenia_raporty_kasy enable row level security;
revoke all on table public.wydarzenia_raporty_kasy from anon, authenticated;
grant select, insert, update, delete on table public.wydarzenia_raporty_kasy to authenticated;
drop policy if exists "wydarzenia_raporty_kasy: administrator" on public.wydarzenia_raporty_kasy;
create policy "wydarzenia_raporty_kasy: administrator" on public.wydarzenia_raporty_kasy
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 4. Dane karty (miejsce, uwagi) -----------------------------------------------------------------------------
create table if not exists public.wydarzenia_rozliczenia (
  wydarzenie_id bigint primary key references public.wydarzenia (id) on delete cascade,
  miejsce text,
  uwagi text,
  zmieniono_at timestamptz not null default now(),
  przez text default nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '')
);
alter table public.wydarzenia_rozliczenia enable row level security;
revoke all on table public.wydarzenia_rozliczenia from anon, authenticated;
grant select, insert, update, delete on table public.wydarzenia_rozliczenia to authenticated;
drop policy if exists "wydarzenia_rozliczenia: administrator" on public.wydarzenia_rozliczenia;
create policy "wydarzenia_rozliczenia: administrator" on public.wydarzenia_rozliczenia
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
