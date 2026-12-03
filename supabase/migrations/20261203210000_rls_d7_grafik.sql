-- RLS punkt D, grupa 7: grafik – zmiany pojedynczych zajęć i stałe zapisy.
-- nadpisania_zajec (zmiana godziny/trenera/limitu, odwołanie, usunięcie zajęć w danym dniu):
--   odczyt – wszyscy (także publiczny grafik i kalendarz); zapis – tylko administrator.
--   Automatyczne odwołanie zajęć przy zbyt małej liczbie osób (uruchamiane w przeglądarce każdej osoby)
--   – funkcja odwolaj_zajecia_za_malo_osob(...): baza sama sprawdza, że zajęć nikt nie przywrócił ani
--   wcześniej nie odwołał, że minął termin z zasad zapisów i że zapisanych jest mniej niż minimum.
--   Dotąd każdy, nawet niezalogowany, mógł zmienić albo odwołać dowolne zajęcia.
-- automatyczne_zapisy (stałe zapisy klubowiczów): odczyt i zapis – tylko administrator
--   (używane wyłącznie w raportach administratora).
-- Cofnięcie: supabase/rollback/20261203210000_rls_d7_grafik.sql

-- 1. Porównywanie nazw zajęć – jak w aplikacji (areClassNamesMatching).
create or replace function public.grafik_nazwa_norm(p text)
returns text
language sql
immutable
set search_path to ''
as $$
  select trim(regexp_replace(
           regexp_replace(translate(lower(coalesce(p, '')), 'ąćęńóśźżáàâäéèêëíìîïúùûüýçñ', 'acenoszzaaaaeeeeiiiiuuuuycn'),
                          '[/\-_,.+&()]', ' ', 'g'),
           '\s+', ' ', 'g'));
$$;

create or replace function public.grafik_nazwy_pasuja(a text, b text)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select case
    when coalesce(a, '') = '' or coalesce(b, '') = '' then false
    else (
      public.grafik_nazwa_norm(a) = public.grafik_nazwa_norm(b)
      or replace(public.grafik_nazwa_norm(a), ' ', '') = replace(public.grafik_nazwa_norm(b), ' ', '')
      or (length(public.grafik_nazwa_norm(a)) >= 5 and length(public.grafik_nazwa_norm(b)) >= 5
          and (strpos(public.grafik_nazwa_norm(a), public.grafik_nazwa_norm(b)) > 0
               or strpos(public.grafik_nazwa_norm(b), public.grafik_nazwa_norm(a)) > 0))
    )
  end;
$$;

-- 2. Automatyczne odwołanie zajęć przy zbyt małej liczbie osób.
--    p_klucze – wszystkie warianty klucza tych samych zajęć w danym dniu (np. 5_03/12, 5_3/12, 5_2026-12-03).
--    Zwraca true, gdy zajęcia zostały odwołane; false – gdy nie spełniają warunków (strona wtedy nic nie robi).
create or replace function public.odwolaj_zajecia_za_malo_osob(
  p_klucze text[], p_tytul text, p_start text, p_end text, p_trainer text, p_limit integer)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_admin boolean := public.is_admin();
  v_id text;
  v_k text;
  v_data date;
  v_tytul text;
  v_t_start text; v_t_end text; v_t_trainer text; v_t_limit integer;
  v_o_start text; v_o_end text; v_o_trainer text; v_o_limit integer;
  v_jest boolean;
  v_start text;
  v_min integer;
  v_termin integer;
  v_minut numeric;
  v_aktywni integer;
  v_zasady record;
begin
  if auth.uid() is null then
    return false;
  end if;
  if p_klucze is null or cardinality(p_klucze) = 0 or cardinality(p_klucze) > 8 then
    return false;
  end if;

  -- wszystkie klucze dotyczą tych samych zajęć (numer z grafiku albo j_numer dla zajęć jednorazowych);
  -- data z wariantu RRRR-MM-DD
  v_id := regexp_replace(p_klucze[1], '_[^_]*$', '');
  if v_id !~ '^(j_)?[0-9]+$' then
    return false;
  end if;
  foreach v_k in array p_klucze loop
    if regexp_replace(v_k, '_[^_]*$', '') <> v_id or v_k !~ '^(j_)?[0-9]+_[0-9/-]+$' then
      return false;
    end if;
    if v_k ~ '_[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      begin
        v_data := to_date(substring(v_k from '[0-9]{4}-[0-9]{2}-[0-9]{2}$'), 'YYYY-MM-DD');
      exception when others then
        return false;
      end;
    end if;
  end loop;

  -- jedno odwołanie naraz dla tych zajęć
  perform pg_advisory_xact_lock(hashtext('odwolanie_' || v_id || '_' || coalesce(v_data::text, '')));

  -- dane zajęć: z grafiku albo jednorazowe
  if v_id like 'j\_%' then
    select j.title, j.start_time, j.end_time, j.trainer, j.limit_miejsc
      into v_tytul, v_t_start, v_t_end, v_t_trainer, v_t_limit
      from public.zajecia_jednorazowe j where j.id::text = substring(v_id from 3);
  else
    select g.title, g.start, g."end", g.trainer, g."limit"
      into v_tytul, v_t_start, v_t_end, v_t_trainer, v_t_limit
      from public.grafik_zajec g where g.id::text = v_id;
  end if;
  v_jest := found;

  -- obecna zmiana tych zajęć (jeśli jest)
  select n.start, n."end", n.trainer, n."limit" into v_o_start, v_o_end, v_o_trainer, v_o_limit
    from public.nadpisania_zajec n
   where n.class_key = any (p_klucze)
   order by n.id desc
   limit 1;

  if not v_admin then
    if v_data is null or not v_jest then
      return false;
    end if;
    -- już odwołane / usunięte
    if exists (select 1 from public.nadpisania_zajec n
                where n.class_key = any (p_klucze) and (n.is_odwolane or n.is_usuniete)) then
      return false;
    end if;
    -- wcześniej odwołane automatycznie albo przywrócone ręcznie przez administratora
    if exists (select 1 from public.booking_logs b
                where b.action_type in ('CLASS_AUTO_CANCELLED', 'CLASS_AUTO_CANCELLED_ON_UNENROLL', 'CLASS_MANUAL_RESTORED')
                  and b.rule_applied in (select 'auto_cancel_guard_' || k from unnest(p_klucze) k)) then
      return false;
    end if;

    -- minimum osób i termin odwołania z zasad zapisów
    select * into v_zasady from public.club_booking_rules limit 1;
    if not found then
      return false;
    end if;
    select max((e.value #>> '{}')::numeric)::integer into v_min
      from jsonb_each(coalesce(v_zasady.min_participants_per_class, '{}'::jsonb)) e
     where jsonb_typeof(e.value) = 'number' and public.grafik_nazwy_pasuja(e.key, v_tytul);
    v_min := coalesce(v_min, v_zasady.min_participants);
    select max((e.value #>> '{}')::numeric)::integer into v_termin
      from jsonb_each(coalesce(v_zasady.auto_cancel_deadline_per_class, '{}'::jsonb)) e
     where jsonb_typeof(e.value) = 'number' and public.grafik_nazwy_pasuja(e.key, v_tytul);
    v_termin := coalesce(v_termin, v_zasady.auto_cancel_deadline_minutes);
    if coalesce(v_min, 0) <= 0 or coalesce(v_termin, 0) <= 0 then
      return false;
    end if;

    v_start := coalesce(nullif(v_o_start, ''), v_t_start, '00:00');
    if v_start !~ '^[0-9]{1,2}:[0-9]{2}' then
      v_start := '00:00';
    end if;
    v_minut := extract(epoch from ((v_data + substring(v_start from '^[0-9]{1,2}:[0-9]{2}')::time)
                                   - (now() at time zone 'Europe/Warsaw'))) / 60;
    -- 5 minut zapasu na różnicę zegarów
    if v_minut > v_termin + 5 then
      return false;
    end if;

    select count(*) into v_aktywni
      from public.zapisy_zajec z
     where z.class_key = any (p_klucze) and z.status = 'zapisany';
    if v_aktywni >= v_min then
      return false;
    end if;
  end if;

  delete from public.nadpisania_zajec n where n.class_key = any (p_klucze);
  insert into public.nadpisania_zajec (class_key, start, "end", trainer, "limit", is_odwolane, is_usuniete)
  select k,
         coalesce(v_o_start, v_t_start, p_start),
         coalesce(v_o_end, v_t_end, p_end),
         coalesce(v_o_trainer, v_t_trainer, p_trainer),
         coalesce(v_o_limit, v_t_limit, p_limit, 12),
         true,
         false
    from unnest(p_klucze) k;
  return true;
end;
$$;
revoke all on function public.odwolaj_zajecia_za_malo_osob(text[], text, text, text, text, integer) from public, anon;
grant execute on function public.odwolaj_zajecia_za_malo_osob(text[], text, text, text, text, integer) to authenticated;

-- 3. nadpisania_zajec
alter table public.nadpisania_zajec enable row level security;
drop policy if exists "nadpisania_zajec: odczyt dla wszystkich" on public.nadpisania_zajec;
create policy "nadpisania_zajec: odczyt dla wszystkich" on public.nadpisania_zajec
  for select to anon, authenticated using (true);
drop policy if exists "nadpisania_zajec: zapis tylko admin" on public.nadpisania_zajec;
create policy "nadpisania_zajec: zapis tylko admin" on public.nadpisania_zajec
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 4. automatyczne_zapisy
alter table public.automatyczne_zapisy enable row level security;
drop policy if exists "automatyczne_zapisy: tylko admin" on public.automatyczne_zapisy;
create policy "automatyczne_zapisy: tylko admin" on public.automatyczne_zapisy
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
