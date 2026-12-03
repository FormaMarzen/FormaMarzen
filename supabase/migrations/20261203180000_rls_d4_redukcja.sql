-- RLS punkt D, grupa 4: wyzwanie redukcji (Analiza formy → Wyzwanie redukcji).
-- klub_redukcja_edycje:
--   odczyt – wszyscy; tworzenie, zmiana, usunięcie – tylko administrator;
--   automatyczna zmiana statusu (zapisy → aktywne po osiągnięciu minimum opłaconych,
--   aktywne → zakonczone dzień po dacie końca) – funkcja redukcja_aktualizuj_statusy(),
--   którą wywołuje strona; zmienia wyłącznie status według tych dwóch reguł.
-- klub_redukcja_uczestnicy:
--   odczyt – zalogowani (ranking imion jak dziś);
--   zapis do wyzwania – klubowicz tylko siebie, administrator każdego;
--   zmiana – klubowicz tylko swój wiersz, administrator każdy;
--   usunięcie – tylko administrator;
--   klubowicz nie może sam zmienić: opłacone, punktów, „brak pomiaru końcowego”
--   (pilnuje tego wyzwalacz redukcja_uczestnicy_ochrona) – może zmienić np. „pokaż pomiary”.
-- klub_redukcja_pomiary (waga, % tłuszczu, mięśnie, tłuszcz wisceralny):
--   odczyt – własne; administrator wszystkie; uczestnik tej samej edycji widzi pomiary
--   osób, które mają włączone „pokaż pomiary”;
--   zapis, zmiana, usunięcie – tylko administrator.
-- Ranking i podium: funkcja redukcja_wyniki(edycja) zwraca dla każdego uczestnika tylko
--   „ma pomiar startowy / końcowy” i punkty – bez wagi i innych pomiarów, więc ranking
--   działa także wtedy, gdy ktoś ukrył pomiary.
-- Cofnięcie: supabase/rollback/20261203180000_rls_d4_redukcja.sql

-- 1. Funkcja przeliczania punktów: stała ścieżka wyszukiwania, bez dostępu dla gości.
alter function public.fn_przelicz_wynik_redukcji(bigint, bigint) set search_path to '';
revoke all on function public.fn_przelicz_wynik_redukcji(bigint, bigint) from public, anon;
grant execute on function public.fn_przelicz_wynik_redukcji(bigint, bigint) to authenticated, service_role;

-- 2. Automatyczne statusy edycji.
create or replace function public.redukcja_aktualizuj_statusy()
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
begin
  if auth.uid() is null then
    return;
  end if;

  update public.klub_redukcja_edycje e
     set status = 'aktywne'
   where e.status = 'zapisy'
     and (select count(*) from public.klub_redukcja_uczestnicy u
           where u.edycja_id = e.id and u.oplacone) >= coalesce(nullif(e.min_uczestnikow, 0), 5);

  update public.klub_redukcja_edycje e
     set status = 'zakonczone'
   where e.status = 'aktywne'
     and e.data_koniec is not null
     and v_dzis > e.data_koniec + 1;
end;
$$;
revoke all on function public.redukcja_aktualizuj_statusy() from public, anon;
grant execute on function public.redukcja_aktualizuj_statusy() to authenticated;

-- 3. Wyniki do rankingu i podium (bez samych pomiarów).
create or replace function public.redukcja_wyniki(p_edycja_id bigint)
returns table (klient_id bigint, ma_start boolean, ma_koniec boolean, punkty numeric)
language sql
stable
security definer
set search_path to ''
as $$
  select u.klient_id,
         s.id is not null as ma_start,
         k.id is not null as ma_koniec,
         case
           when s.id is not null and k.id is not null then round(
               (case when coalesce(s.waga_kg, 0) > 0
                     then (s.waga_kg - coalesce(k.waga_kg, 0)) / s.waga_kg * 100 else 0 end)
             + (coalesce(s.fat_proc, 0) - coalesce(k.fat_proc, 0)) * 1.5
             + (case when coalesce(s.muscle_kg, 0) > 0
                     then (coalesce(k.muscle_kg, 0) - s.muscle_kg) / s.muscle_kg * 100 * 1.2 else 0 end)
             + (coalesce(s.visceral_level, 0) - coalesce(k.visceral_level, 0)) * 2.0
           , 2)
           else coalesce(u.punkty_calkowite, 0)
         end as punkty
    from public.klub_redukcja_uczestnicy u
    left join public.klub_redukcja_pomiary s
           on s.edycja_id = u.edycja_id and s.klient_id = u.klient_id and s.etap = 'start'
    left join public.klub_redukcja_pomiary k
           on k.edycja_id = u.edycja_id and k.klient_id = u.klient_id and k.etap = 'koniec'
   where u.edycja_id = p_edycja_id
     and auth.uid() is not null;
$$;
revoke all on function public.redukcja_wyniki(bigint) from public, anon;
grant execute on function public.redukcja_wyniki(bigint) to authenticated;

-- 4. Ochrona pól, których klubowicz nie może sam zmienić.
create or replace function public.redukcja_uczestnicy_ochrona()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  -- Serwer (klucz serwisowy), funkcje bazy i administrator – bez ograniczeń.
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.punkty_calkowite := 0;
    new.brak_pomiaru_koncowego := false;
    -- „Opłacone” od razu tylko przy płatności z portfela (portfel pobiera strona;
    -- pełne przeniesienie płatności portfelem na serwer – w grupie „klienci”).
    if coalesce(new.metoda_platnosci, '') <> 'portfel' then
      new.oplacone := false;
    end if;
  else
    new.edycja_id := old.edycja_id;
    new.klient_id := old.klient_id;
    new.punkty_calkowite := old.punkty_calkowite;
    new.brak_pomiaru_koncowego := old.brak_pomiaru_koncowego;
    -- Już opłaconego nie da się „odpłacić” ponownym zapisem; nieopłacony może
    -- zostać opłacony tylko portfelem (jak przy pierwszym zapisie).
    if old.oplacone or coalesce(new.metoda_platnosci, '') <> 'portfel' then
      new.oplacone := old.oplacone;
    end if;
    if old.oplacone then
      new.metoda_platnosci := old.metoda_platnosci;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_redukcja_uczestnicy_ochrona on public.klub_redukcja_uczestnicy;
create trigger trg_redukcja_uczestnicy_ochrona
  before insert or update on public.klub_redukcja_uczestnicy
  for each row execute function public.redukcja_uczestnicy_ochrona();

-- 5. klub_redukcja_edycje
alter table public.klub_redukcja_edycje enable row level security;
drop policy if exists "klub_redukcja_edycje: odczyt dla wszystkich" on public.klub_redukcja_edycje;
create policy "klub_redukcja_edycje: odczyt dla wszystkich" on public.klub_redukcja_edycje
  for select to anon, authenticated using (true);
drop policy if exists "klub_redukcja_edycje: zapis tylko admin" on public.klub_redukcja_edycje;
create policy "klub_redukcja_edycje: zapis tylko admin" on public.klub_redukcja_edycje
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 6. klub_redukcja_uczestnicy
alter table public.klub_redukcja_uczestnicy enable row level security;
drop policy if exists "klub_redukcja_uczestnicy: odczyt dla zalogowanych" on public.klub_redukcja_uczestnicy;
create policy "klub_redukcja_uczestnicy: odczyt dla zalogowanych" on public.klub_redukcja_uczestnicy
  for select to authenticated using (true);
drop policy if exists "klub_redukcja_uczestnicy: zapis siebie" on public.klub_redukcja_uczestnicy;
create policy "klub_redukcja_uczestnicy: zapis siebie" on public.klub_redukcja_uczestnicy
  for insert to authenticated
  with check (public.is_admin() or klient_id in (select public.moje_id_klienta()));
drop policy if exists "klub_redukcja_uczestnicy: zmiana swojego" on public.klub_redukcja_uczestnicy;
create policy "klub_redukcja_uczestnicy: zmiana swojego" on public.klub_redukcja_uczestnicy
  for update to authenticated
  using (public.is_admin() or klient_id in (select public.moje_id_klienta()))
  with check (public.is_admin() or klient_id in (select public.moje_id_klienta()));
drop policy if exists "klub_redukcja_uczestnicy: usuniecie tylko admin" on public.klub_redukcja_uczestnicy;
create policy "klub_redukcja_uczestnicy: usuniecie tylko admin" on public.klub_redukcja_uczestnicy
  for delete to authenticated using (public.is_admin());

-- 7. klub_redukcja_pomiary
alter table public.klub_redukcja_pomiary enable row level security;
drop policy if exists "klub_redukcja_pomiary: odczyt swoich i udostepnionych" on public.klub_redukcja_pomiary;
create policy "klub_redukcja_pomiary: odczyt swoich i udostepnionych" on public.klub_redukcja_pomiary
  for select to authenticated
  using (
    public.is_admin()
    or klient_id in (select public.moje_id_klienta())
    or (
      exists (select 1 from public.klub_redukcja_uczestnicy u
               where u.edycja_id = klub_redukcja_pomiary.edycja_id
                 and u.klient_id = klub_redukcja_pomiary.klient_id
                 and u.pokaz_pomiary is not false)
      and exists (select 1 from public.klub_redukcja_uczestnicy ja
                   where ja.edycja_id = klub_redukcja_pomiary.edycja_id
                     and ja.klient_id in (select public.moje_id_klienta()))
    )
  );
drop policy if exists "klub_redukcja_pomiary: zapis tylko admin" on public.klub_redukcja_pomiary;
create policy "klub_redukcja_pomiary: zapis tylko admin" on public.klub_redukcja_pomiary
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
