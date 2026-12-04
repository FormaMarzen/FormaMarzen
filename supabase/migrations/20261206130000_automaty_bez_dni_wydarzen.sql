-- Automaty grafiku pomijają dni wydarzeń klubu (04.12.2026, po przełączeniu automatów na „wykonanie”).
-- automat_zajecia to wspólny opis zajęć dla automat_zwolnij_krzeselko, automat_awansuj, automat_odwolaj
-- i automat_po_wypisie: w dniu wydarzenia (wydarzenie_w_dniu) zwraca „brak zajęć”, więc żaden automat nic nie zmienia
-- (bez odwołań „za mało chętnych” i powiadomień w święta). Zmiana: tylko jeden warunek na początku funkcji.

create or replace function public.automat_zajecia(p_id text, p_data date)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_klucz text;
  v_klucze text[];
  v_straz text[];
  v_dzien text;
  v_tytul text;
  t_start text; t_end text; t_trainer text; t_limit integer;
  o_start text; o_end text; o_trainer text; o_limit integer;
  v_odw boolean;
  v_start text;
  v_hm text;
  v_minut numeric;
  v_min integer;
  v_termin integer;
  v_zasady record;
begin
  if p_id is null or p_id !~ '^(j_)?[0-9]+$' or p_data is null then
    return null;
  end if;
  if extract(isodow from p_data) > 5 then
    return null;
  end if;
  -- dzień wydarzenia klubu (święto, obóz…) – zajęcia się nie odbywają, automaty niczego nie robią
  if public.wydarzenie_w_dniu(p_data) is not null then
    return null;
  end if;
  v_klucz := p_id || '_' || to_char(p_data, 'DD/MM');
  v_klucze := array(select distinct x from unnest(array[
                 v_klucz,
                 p_id || '_' || extract(day from p_data)::integer || '/' || extract(month from p_data)::integer,
                 p_id || '_' || to_char(p_data, 'YYYY-MM-DD')]) x);
  v_straz := array(select 'auto_cancel_guard_' || x from unnest(v_klucze) x);

  if p_id like 'j\_%' then
    select j.title, j.start_time, j.end_time, j.trainer, j.limit_miejsc
      into v_tytul, t_start, t_end, t_trainer, t_limit
      from public.zajecia_jednorazowe j
     where j.id::text = substring(p_id from 3)
       and j.display_date in (to_char(p_data, 'DD/MM'), extract(day from p_data)::integer || '/' || extract(month from p_data)::integer)
     limit 1;
  else
    v_dzien := (array['pon', 'wt', 'sr', 'czw', 'pt'])[extract(isodow from p_data)::integer];
    select g.title, g.start, g."end", g.trainer, g."limit"
      into v_tytul, t_start, t_end, t_trainer, t_limit
      from public.grafik_zajec g
     where g.id::text = p_id
       and coalesce(g.days ->> v_dzien, '') not in ('', 'false', '0', 'null')
     limit 1;
  end if;
  if not found then
    return null;
  end if;

  select n.start, n."end", n.trainer, n."limit" into o_start, o_end, o_trainer, o_limit
    from public.nadpisania_zajec n
   where n.class_key = any (v_klucze)
   order by n.id desc
   limit 1;
  select coalesce(bool_or(coalesce(n.is_odwolane, false) or coalesce(n.is_usuniete, false)), false) into v_odw
    from public.nadpisania_zajec n
   where n.class_key = any (v_klucze);

  v_start := coalesce(nullif(o_start, ''), t_start);
  v_hm := coalesce(substring(coalesce(v_start, '') from '^[0-9]{1,2}:[0-9]{2}'), '00:00');
  v_minut := extract(epoch from ((p_data + v_hm::time) - (now() at time zone 'Europe/Warsaw'))) / 60;

  select * into v_zasady from public.club_booking_rules r order by r.created_at desc limit 1;
  if found then
    select max((e.value #>> '{}')::numeric)::integer into v_min
      from jsonb_each(coalesce(v_zasady.min_participants_per_class, '{}'::jsonb)) e
     where jsonb_typeof(e.value) = 'number' and public.grafik_nazwy_pasuja(e.key, v_tytul);
    v_min := coalesce(v_min, v_zasady.min_participants);
    select max((e.value #>> '{}')::numeric)::integer into v_termin
      from jsonb_each(coalesce(v_zasady.auto_cancel_deadline_per_class, '{}'::jsonb)) e
     where jsonb_typeof(e.value) = 'number' and public.grafik_nazwy_pasuja(e.key, v_tytul);
    v_termin := coalesce(v_termin, v_zasady.auto_cancel_deadline_minutes);
  end if;

  return jsonb_build_object(
    'id', p_id,
    'data', p_data,
    'klucz', v_klucz,
    'klucze', to_jsonb(v_klucze),
    'tytul', coalesce(v_tytul, ''),
    'start', v_start,
    'end', coalesce(o_end, t_end),
    'trainer', coalesce(o_trainer, t_trainer),
    'limit', coalesce(nullif(o_limit, 0), nullif(t_limit, 0), 12),
    'odwolane', v_odw,
    'przywrocone', exists (
       select 1 from public.booking_logs b
        where b.action_type = 'CLASS_MANUAL_RESTORED'
          and (b.rule_applied = any (v_straz)
               or b.payload ->> 'class_key' = any (v_klucze)
               or (jsonb_typeof(b.payload -> 'variant_keys') = 'array' and b.payload -> 'variant_keys' ?| v_klucze))),
    'straznik', exists (
       select 1 from public.booking_logs b
        where b.action_type in ('CLASS_AUTO_CANCELLED', 'CLASS_AUTO_CANCELLED_ON_UNENROLL', 'CLASS_MANUAL_RESTORED')
          and b.rule_applied = any (v_straz)),
    'min', v_min,
    'termin', v_termin,
    'minut', v_minut
  );
end;
$$;

