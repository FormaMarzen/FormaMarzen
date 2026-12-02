-- HISTORIA KARNETÓW (dziennik zmian)
-- Od chwili wgrania baza sama zapisuje każdą zmianę karnetów klubowicza:
--   dodanie karnetu, zmianę ważności / raty / zawieszenia / blokady oraz usunięcie karnetu z profilu.
-- Zapis robi wyzwalacz (trigger) na tabeli klienci – działa niezależnie od tego,
-- która strona aplikacji (klubowicz, administrator, płatność Autopay, automaty) zmieniła karnet.
--
-- BEZPIECZEŃSTWO DZIAŁANIA: wyzwalacz ma własną obsługę błędów – jeśli cokolwiek w nim
-- się nie uda, zmiana karnetu klubowicza i tak zostaje zapisana (nic nie jest blokowane).
-- Odczyt dziennika: tylko administrator. Nikt nie może go ręcznie zmieniać ani kasować z aplikacji.
--
-- Cofnięcie: supabase/rollback/20261202120000_karnety_historia.sql

create table if not exists public.karnety_historia_zmiany (
  id bigint generated always as identity primary key,
  klient_id bigint not null,
  karnet_id text not null,
  czas timestamptz not null default now(),
  zdarzenie text not null,          -- stan_poczatkowy | dodany | zmiana | usuniety
  nazwa text,
  wazny_do_przed text,
  wazny_do_po text,
  zawieszony_od text,
  zawieszony_do text,
  rata text,
  karnet jsonb,                      -- karnet po zmianie (przy usunięciu: ostatni stan przed usunięciem)
  kto text                           -- e-mail osoby zalogowanej albo 'system'
);

create index if not exists karnety_historia_zmiany_klient_czas_idx
  on public.karnety_historia_zmiany (klient_id, czas desc);

alter table public.karnety_historia_zmiany enable row level security;

drop policy if exists "karnety_historia_zmiany: odczyt tylko admin" on public.karnety_historia_zmiany;
create policy "karnety_historia_zmiany: odczyt tylko admin" on public.karnety_historia_zmiany
  for select to authenticated using (public.is_admin());

create or replace function public.karnety_historia_zapisz()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  stare jsonb;
  nowe jsonb;
  k jsonb;
  s jsonb;
  kid text;
  kto text;
begin
  begin
    stare := case when tg_op = 'UPDATE' and jsonb_typeof(old."karnetyKlubowicza") = 'array'
                  then old."karnetyKlubowicza" else '[]'::jsonb end;
    nowe := case when jsonb_typeof(new."karnetyKlubowicza") = 'array'
                 then new."karnetyKlubowicza" else '[]'::jsonb end;

    if stare = nowe then
      return null;
    end if;

    kto := coalesce(
      nullif(lower(current_setting('request.jwt.claims', true)::jsonb ->> 'email'), ''),
      'system'
    );

    -- karnety nowe albo zmienione
    for k in select value from jsonb_array_elements(nowe) loop
      if jsonb_typeof(k) <> 'object' then continue; end if;
      kid := coalesce(k ->> 'id', k ->> 'nazwa', '?');
      s := null;
      select e.value into s from jsonb_array_elements(stare) e
        where jsonb_typeof(e.value) = 'object' and coalesce(e.value ->> 'id', e.value ->> 'nazwa', '?') = kid
        limit 1;

      if s is null then
        insert into public.karnety_historia_zmiany
          (klient_id, karnet_id, zdarzenie, nazwa, wazny_do_przed, wazny_do_po, zawieszony_od, zawieszony_do, rata, karnet, kto)
        values
          (new.id, kid, 'dodany', k ->> 'nazwa', null, k ->> 'waznyDo', k ->> 'zawieszonyOd', k ->> 'zawieszonyDo', k ->> 'rata', k, kto);
      elsif (s ->> 'nazwa', s ->> 'waznyDo', s ->> 'zawieszonyOd', s ->> 'zawieszonyDo', s ->> 'rata',
             s ->> 'blokadaDo', s -> 'historiaZawieszen', s -> 'historiaPrzedluzen')
            is distinct from
            (k ->> 'nazwa', k ->> 'waznyDo', k ->> 'zawieszonyOd', k ->> 'zawieszonyDo', k ->> 'rata',
             k ->> 'blokadaDo', k -> 'historiaZawieszen', k -> 'historiaPrzedluzen') then
        insert into public.karnety_historia_zmiany
          (klient_id, karnet_id, zdarzenie, nazwa, wazny_do_przed, wazny_do_po, zawieszony_od, zawieszony_do, rata, karnet, kto)
        values
          (new.id, kid, 'zmiana', k ->> 'nazwa', s ->> 'waznyDo', k ->> 'waznyDo', k ->> 'zawieszonyOd', k ->> 'zawieszonyDo', k ->> 'rata', k, kto);
      end if;
    end loop;

    -- karnety usunięte z profilu
    for s in select value from jsonb_array_elements(stare) loop
      if jsonb_typeof(s) <> 'object' then continue; end if;
      kid := coalesce(s ->> 'id', s ->> 'nazwa', '?');
      if not exists (
        select 1 from jsonb_array_elements(nowe) e
        where jsonb_typeof(e.value) = 'object' and coalesce(e.value ->> 'id', e.value ->> 'nazwa', '?') = kid
      ) then
        insert into public.karnety_historia_zmiany
          (klient_id, karnet_id, zdarzenie, nazwa, wazny_do_przed, wazny_do_po, zawieszony_od, zawieszony_do, rata, karnet, kto)
        values
          (new.id, kid, 'usuniety', s ->> 'nazwa', s ->> 'waznyDo', null, s ->> 'zawieszonyOd', s ->> 'zawieszonyDo', s ->> 'rata', s, kto);
      end if;
    end loop;
  exception when others then
    -- nigdy nie blokujemy zmiany karnetu klubowicza z powodu dziennika
    raise warning 'karnety_historia_zapisz: %', sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function public.karnety_historia_zapisz() from public, anon, authenticated;

drop trigger if exists karnety_historia_zmiany_trg on public.klienci;
create trigger karnety_historia_zmiany_trg
  after insert or update of "karnetyKlubowicza" on public.klienci
  for each row execute function public.karnety_historia_zapisz();

-- Stan początkowy: zapamiętujemy obecne karnety wszystkich klubowiczów (punkt startowy dziennika).
insert into public.karnety_historia_zmiany
  (klient_id, karnet_id, zdarzenie, nazwa, wazny_do_przed, wazny_do_po, zawieszony_od, zawieszony_do, rata, karnet, kto)
select c.id, coalesce(e.value ->> 'id', e.value ->> 'nazwa', '?'), 'stan_poczatkowy', e.value ->> 'nazwa', null,
       e.value ->> 'waznyDo', e.value ->> 'zawieszonyOd', e.value ->> 'zawieszonyDo', e.value ->> 'rata', e.value, 'system'
from public.klienci c
cross join lateral jsonb_array_elements(case when jsonb_typeof(c."karnetyKlubowicza") = 'array' then c."karnetyKlubowicza" else '[]'::jsonb end) e
where jsonb_typeof(e.value) = 'object'
  and not exists (select 1 from public.karnety_historia_zmiany h where h.zdarzenie = 'stan_poczatkowy' and h.klient_id = c.id);
