-- Umowy 12M: podpisane przedłużenie (albo nowa umowa przy przedłużeniu) trzeba opłacić w 3 dni.
-- Decyzja właściciela (09.12.2026): „Pierwszą płatność”:
--   * jest prorata → w ciągu 3 dni od podpisu klubowicz płaci proratę,
--   * nie ma proraty → w ciągu 3 dni od podpisu płaci z góry ratę 1 / 12 nowej umowy.
-- Bez tej płatności przedłużenie przepada – tak samo jak przy zakupie nowej umowy (umowy_zakup_wygas).
--
--  * umowy_przedluzenie_wygas() – serwer co godzinę (minuta 23):
--      - usuwa z karnetu pole „przedluzenie” (bonus za zawieszenie, jeśli był już włączony, zostaje),
--      - umowa przedłużenia → status „anulowana”, anulował: „brak zapłaty w 3 dni”,
--      - wiadomość na czacie od „Forma Marzeń (System)”.
--    Pomija karnety z wypowiedzeniem (wypowiedzenie samo ustala koniec umowy i raty do zapłaty).
--  * p_wykonaj = false – tylko podgląd (lista, nic się nie zmienia); p_teraz – „teraz” do testów.
--
-- Wycofanie: supabase/rollback/20261228090000_umowy_przedluzenie_3_dni.sql

create or replace function public.umowy_przedluzenie_wygas(p_wykonaj boolean default true, p_teraz timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
  v jsonb;
  k jsonb;
  p jsonb;
  nowa jsonb;
  zmiana boolean;
  v_podpisano timestamptz;
  v_umowa record;
  lista jsonb := '[]'::jsonb;
begin
  for c in
    select kl.id, kl."karnetyKlubowicza" as karnety
      from public.klienci kl
     where kl."karnetyKlubowicza"::text like '%przedluzenie%'
     order by kl.id
     for update
  loop
    v := public.umowa_karnety_klienta(c.karnety);
    if jsonb_typeof(v) is distinct from 'array' then
      continue;
    end if;
    nowa := '[]'::jsonb;
    zmiana := false;
    for k in select e from jsonb_array_elements(v) e loop
      p := case when jsonb_typeof(k) = 'object' then k -> 'przedluzenie' end;
      if jsonb_typeof(p) = 'object'
         -- pierwsza płatność zrobiona: opłacona prorata (bez proraty – zapłata raty 1 / 12 usuwa „przedluzenie”)
         and not (coalesce((p ->> 'prorata_kwota')::numeric, 0) > 0 and coalesce((p ->> 'prorata_oplacona')::boolean, false))
         and not (k ? 'wypowiedzenie') and not (p ? 'koniec_wypowiedzenia')
      then
        v_umowa := null;
        select u.id, u.status, u.podpisano_at into v_umowa
          from public.umowy u where u.id::text = p ->> 'umowa_id' limit 1;
        v_podpisano := coalesce(v_umowa.podpisano_at,
                                ((p ->> 'podpisano')::date)::timestamp at time zone 'Europe/Warsaw');
        if v_podpisano is not null and v_podpisano + interval '3 days' <= p_teraz then
          lista := lista || jsonb_build_array(jsonb_build_object(
            'klient_id', c.id, 'karnet_id', k ->> 'id', 'umowa_id', p -> 'umowa_id', 'nazwa', p ->> 'nazwa',
            'podpisano', v_podpisano, 'termin', v_podpisano + interval '3 days',
            'etap', case when coalesce((p ->> 'prorata_kwota')::numeric, 0) > 0 then 'prorata' else 'rata 1 / 12' end));
          if p_wykonaj then
            k := k - 'przedluzenie';
            zmiana := true;
            if v_umowa.id is not null and v_umowa.status = 'podpisana' then
              update public.umowy u set status = 'anulowana', anulowano_at = now(), anulowal = 'brak zapłaty w 3 dni'
               where u.id = v_umowa.id;
            end if;
            insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
            values (5000, 'Forma Marzeń (System)', null, c.id, null,
                    case when p ->> 'typ' = 'nowa' then 'Nowa umowa „' else 'Przedłużenie umowy „' end
                    || coalesce(p ->> 'nazwa', 'umowa 12 miesięcy')
                    || case when p ->> 'typ' = 'nowa' then '” podpisana ' else '” podpisane ' end
                    || to_char(v_podpisano at time zone 'Europe/Warsaw', 'DD.MM.YYYY')
                    || case when p ->> 'typ' = 'nowa' then ' nie została opłacona' else ' nie zostało opłacone' end
                    || ' w ciągu 3 dni ('
                    || case when coalesce((p ->> 'prorata_kwota')::numeric, 0) > 0 then 'prorata' else 'rata 1 / 12 nowej umowy' end
                    || case when p ->> 'typ' = 'nowa' then '), dlatego wygasła.' else '), dlatego wygasło.' end
                    || ' Jeśli nadal chcesz przedłużyć umowę, zrób to ponownie w zakładce Karnet '
                    || '(dopóki trwa czas na przedłużenie) albo napisz do obsługi klubu.',
                    false, false, '{}'::jsonb);
          end if;
        end if;
      end if;
      nowa := nowa || jsonb_build_array(k);
    end loop;
    if zmiana then
      -- zapis w tej samej postaci, w jakiej był (tablica albo tekst z tablicą)
      update public.klienci kl
         set "karnetyKlubowicza" = case when jsonb_typeof(c.karnety) = 'string' then to_jsonb(nowa::text) else nowa end
       where kl.id = c.id;
    end if;
  end loop;
  return jsonb_build_object('wykonano', p_wykonaj, 'liczba', jsonb_array_length(lista), 'lista', lista);
end;
$$;
revoke all on function public.umowy_przedluzenie_wygas(boolean, timestamptz) from public, anon, authenticated;

-- Harmonogram: co godzinę, minuta 23 (tylko tam, gdzie jest pg_cron – na produkcji; baza testowa go nie ma)
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('umowy-przedluzenie-wygas') where exists (select 1 from cron.job where jobname = 'umowy-przedluzenie-wygas');
    perform cron.schedule('umowy-przedluzenie-wygas', '23 * * * *', 'select public.umowy_przedluzenie_wygas(true);');
  end if;
end;
$cron$;
