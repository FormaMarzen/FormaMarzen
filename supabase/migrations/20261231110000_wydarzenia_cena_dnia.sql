-- Wydarzenia: cena rosnąca codziennie między pulami + liczniki, 10.12.2026
--
-- Przed zmianą cena wydarzenia skakała tylko na granicy puli (np. 1000 zł do 31.01, od 1.02 od razu 1150 zł),
-- a strona liczyła „aktualną pulę” sama, według daty UTC.
--
-- Po zmianie (krok 4 przebudowy Wydarzeń, decyzje właściciela z 10.12.2026):
--  * cena rośnie codziennie: różnica między ceną bieżącej puli a ceną następnej puli dzielona na dni bieżącej puli,
--    zaokrąglona do pełnej złotówki (1000 zł w puli 1–31.01, następna 1150 zł → 1.01: 1000, 2.01: 1005, …, 31.01: 1145,
--    1.02: 1150),
--  * gdy pula wyprzeda się przed końcem, następna startuje od razu (tego samego dnia) od swojej ceny, a różnica do
--    kolejnej ceny jest dzielona na dni, które zostały do końca tej następnej puli,
--  * ostatnia pula ma stałą cenę (właściciel może dodać ostatni próg z datą wydarzenia i ceną docelową),
--  * niesprzedane miejsca puli po jej terminie przepadają (jak dotąd),
--  * dzień liczony według czasu polskiego,
--  * dzień wyprzedania puli zapisuje się sam w wydarzenia_progi_cenowe.wyprzedana_dnia (gdy liczba miejsc spada do 0;
--    gdy administrator doda miejsca – data znika),
--  * wydarzenie_cena_dnia(wydarzenie, dzień) – cena na dany dzień (użyje jej też zapis na wydarzenie w kroku 5),
--    wydarzenia_ceny_dnia() – cena dziś i jutro dla wszystkich wydarzeń z pulami (dla strony: liczniki
--    „Sprzedaż startuje za…”, „Koniec puli za…”, „Jutro cena: …”).
-- Pule z ceną w postaci samego tekstu (np. „Wkrótce”) nie biorą udziału w liczeniu.
-- Cofnięcie: supabase/rollback/20261231110000_wydarzenia_cena_dnia.sql

-- 1. Dzień wyprzedania puli
alter table public.wydarzenia_progi_cenowe add column if not exists wyprzedana_dnia date;

create or replace function public.wydarzenia_progi_wyprzedana()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(new.liczba_miejsc, 0) > 0 then
    new.wyprzedana_dnia := null;
  elsif new.wyprzedana_dnia is null then
    new.wyprzedana_dnia := (now() at time zone 'Europe/Warsaw')::date;
  end if;
  return new;
end;
$$;
revoke all on function public.wydarzenia_progi_wyprzedana() from public, anon, authenticated;
drop trigger if exists wydarzenia_progi_wyprzedana on public.wydarzenia_progi_cenowe;
create trigger wydarzenia_progi_wyprzedana
  before insert or update on public.wydarzenia_progi_cenowe
  for each row execute function public.wydarzenia_progi_wyprzedana();

-- pule, które już teraz nie mają miejsc (dzień wyprzedania nieznany – przyjmujemy dzień ich końca albo dziś, co wcześniejsze)
update public.wydarzenia_progi_cenowe p
   set wyprzedana_dnia = least(p.data_do, (now() at time zone 'Europe/Warsaw')::date)
 where coalesce(p.liczba_miejsc, 0) <= 0 and p.wyprzedana_dnia is null and p.data_do is not null;

-- 2. Cena na dany dzień
--    etap: 'trwa' (sprzedaż w puli), 'przed' (sprzedaż jeszcze nie ruszyła albo przerwa między pulami),
--          'koniec' (brak wolnych miejsc w pulach albo terminy minęły), 'brak_pul' (wydarzenie bez pul z ceną)
create or replace function public.wydarzenie_cena_dnia(p_wydarzenie_id bigint, p_dzien date default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_dzien date := coalesce(p_dzien, (now() at time zone 'Europe/Warsaw')::date);
  r record;
  v_id bigint[] := '{}';
  v_cena numeric[] := '{}';
  v_od date[] := '{}';
  v_do date[] := '{}';
  v_wolne integer[] := '{}';
  v_wypr date[] := '{}';
  v_start date[] := '{}';
  n integer;
  i integer;
  s date;
  a integer;
  b integer;
  v_dni integer;
  v_k integer;
  v_wynik numeric;
begin
  -- pule w tej samej kolejności co na stronie (termin końca, początek, kolejność)
  for r in
    select x.id, public.portfel_liczba(x.cena) as c, x.data_od, x.data_do,
           coalesce(x.liczba_miejsc, 0) as wolne, x.wyprzedana_dnia
      from public.wydarzenia_progi_cenowe x
     where x.wydarzenie_id = p_wydarzenie_id and x.data_do is not null
     order by x.data_do, x.data_od nulls first, x.kolejnosc, x.id
  loop
    continue when r.c is null;
    v_id := array_append(v_id, r.id);
    v_cena := array_append(v_cena, r.c);
    v_od := array_append(v_od, r.data_od);
    v_do := array_append(v_do, r.data_do);
    v_wolne := array_append(v_wolne, r.wolne);
    v_wypr := array_append(v_wypr, r.wyprzedana_dnia);
  end loop;
  n := coalesce(array_length(v_id, 1), 0);
  if n = 0 then
    return jsonb_build_object('etap', 'brak_pul', 'dzien', v_dzien);
  end if;

  -- dzień startu sprzedaży każdej puli: jej „od” (albo dzień po końcu poprzedniej);
  -- gdy poprzednia wyprzedała się wcześniej – od dnia wyprzedania (ale nie przed startem poprzedniej)
  for i in 1..n loop
    s := v_od[i];
    if i > 1 then
      if s is null then
        s := v_do[i - 1] + 1;
      end if;
      if v_wypr[i - 1] is not null then
        s := least(s, greatest(v_wypr[i - 1], coalesce(v_start[i - 1], v_wypr[i - 1])));
      end if;
    end if;
    v_start := array_append(v_start, s);
  end loop;

  -- bieżąca pula: pierwsza z wolnymi miejscami, której termin nie minął i której sprzedaż już ruszyła
  a := null;
  for i in 1..n loop
    if v_wolne[i] > 0 and v_do[i] >= v_dzien and (v_start[i] is null or v_start[i] <= v_dzien) then
      a := i;
      exit;
    end if;
  end loop;

  if a is null then
    -- najbliższa pula, której sprzedaż dopiero ruszy
    b := null;
    for i in 1..n loop
      if v_wolne[i] > 0 and v_do[i] >= v_dzien and v_start[i] > v_dzien
         and (b is null or v_start[i] < v_start[b]) then
        b := i;
      end if;
    end loop;
    if b is null then
      return jsonb_build_object('etap', 'koniec', 'dzien', v_dzien);
    end if;
    return jsonb_build_object('etap', 'przed', 'dzien', v_dzien, 'pula_id', v_id[b], 'pula_nr', b,
                              'cena', round(v_cena[b]), 'sprzedaz_start', v_start[b], 'pula_koniec', v_do[b],
                              'miejsca_wolne', v_wolne[b]);
  end if;

  -- cena rośnie codziennie do ceny następnej puli (ostatnia pula – cena stała)
  v_wynik := v_cena[a];
  if a < n and v_start[a] is not null and v_do[a] >= v_start[a] then
    v_dni := v_do[a] - v_start[a] + 1;
    v_k := least(greatest(v_dzien - v_start[a], 0), v_dni - 1);
    v_wynik := v_cena[a] + (v_cena[a + 1] - v_cena[a]) * v_k / v_dni;
  end if;

  return jsonb_build_object('etap', 'trwa', 'dzien', v_dzien, 'pula_id', v_id[a], 'pula_nr', a,
                            'cena', round(v_wynik), 'pula_start', v_start[a], 'pula_koniec', v_do[a],
                            'miejsca_wolne', v_wolne[a], 'cena_puli', round(v_cena[a]),
                            'cena_nastepnej', case when a < n then round(v_cena[a + 1]) end);
end;
$$;
revoke all on function public.wydarzenie_cena_dnia(bigint, date) from public, anon, authenticated;
grant execute on function public.wydarzenie_cena_dnia(bigint, date) to authenticated;

-- 3. Cena dziś i jutro dla wszystkich wydarzeń z pulami (strona Wydarzeń)
create or replace function public.wydarzenia_ceny_dnia()
returns table (wydarzenie_id bigint, dzis jsonb, jutro jsonb)
language sql
stable
set search_path = ''
as $$
  with d as (select (now() at time zone 'Europe/Warsaw')::date as dzien)
  select w.id,
         public.wydarzenie_cena_dnia(w.id, d.dzien),
         public.wydarzenie_cena_dnia(w.id, d.dzien + 1)
    from public.wydarzenia w, d
   where exists (select 1 from public.wydarzenia_progi_cenowe p where p.wydarzenie_id = w.id)
   order by w.id;
$$;
revoke all on function public.wydarzenia_ceny_dnia() from public, anon, authenticated;
grant execute on function public.wydarzenia_ceny_dnia() to authenticated;
