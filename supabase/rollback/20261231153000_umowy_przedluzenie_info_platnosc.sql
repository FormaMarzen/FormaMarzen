-- Cofnięcie migracji 20261231153000_umowy_przedluzenie_info_platnosc.sql

-- poprzednia wersja podpisu umowy (z 20261225090000_umowy_wzory_v2.sql)
create or replace function public.umowa_podpisz(p_umowa_id bigint, p_zgoda_umowa boolean, p_zgoda_start boolean,
                                                p_oswiadczenie boolean, p_urzadzenie text default null)
returns public.umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  u public.umowy;
  v_tresc text;
  v_dane jsonb;
  v_teraz timestamptz := now();
  v_naglowki json;
  v_ip text;
  v_wynik public.umowy;
begin
  select * into u from public.umowy x where x.id = p_umowa_id for update;
  if not found or u.klient_id is null or not exists (select 1 from public.moje_id_klienta() m where m = u.klient_id) then
    raise exception 'Umowę podpisuje tylko sam klubowicz w swojej aplikacji.' using errcode = '42501';
  end if;
  if u.status <> 'do_podpisu' then
    raise exception 'Ta umowa nie czeka na podpis.' using errcode = '22023';
  end if;
  if u.podpisz_do is not null and u.podpisz_do < v_teraz then
    raise exception 'Czas na podpisanie tej umowy minął – skontaktuj się z klubem.' using errcode = '22023';
  end if;
  if not (coalesce(p_zgoda_umowa, false) and coalesce(p_zgoda_start, false) and coalesce(p_oswiadczenie, false)) then
    raise exception 'Zaznacz obie zgody i oświadczenie o prawdziwości danych.' using errcode = '22023';
  end if;
  v_dane := public.umowa_dane_uczestnika(u.klient_id);
  if coalesce(v_dane ->> 'pesel', '') = '' then
    raise exception 'Najpierw uzupełnij dane do umowy (PESEL, dowód osobisty, adres).' using errcode = '22023';
  end if;
  if coalesce(v_dane ->> 'imie', '') = '' or coalesce(v_dane ->> 'nazwisko', '') = '' then
    raise exception 'W profilu brakuje imienia lub nazwiska – skontaktuj się z klubem.' using errcode = '22023';
  end if;

  select w.tresc into v_tresc from public.umowy_wzory w where w.id = u.wzor_id;
  v_tresc := public.umowa_wypelnij_umowa(v_tresc, v_dane, u, v_teraz);

  begin
    v_naglowki := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_naglowki := null;
  end;
  v_ip := nullif(trim(split_part(coalesce(v_naglowki ->> 'x-forwarded-for', v_naglowki ->> 'x-real-ip', ''), ',', 1)), '');

  update public.umowy x
     set status = 'podpisana',
         dane_uczestnika = v_dane,
         tresc = v_tresc,
         tresc_sha256 = encode(sha256(convert_to(v_tresc, 'UTF8')), 'hex'),
         zgoda_umowa = true,
         zgoda_start_przed_14_dni = true,
         oswiadczenie_dane_prawdziwe = true,
         podpisano_at = v_teraz,
         podpis_email = lower(coalesce(auth.jwt() ->> 'email', '')),
         podpis_ip = v_ip,
         podpis_urzadzenie = left(coalesce(nullif(v_naglowki ->> 'user-agent', ''), p_urzadzenie, ''), 400)
   where x.id = u.id
  returning * into v_wynik;
  -- umowa przedłużenia (krok 3): zapis w karnecie i bonus za zawieszenie – razem z podpisem
  if v_wynik.szczegoly ? 'karnet_id' then
    perform public.umowa_przedluzenie_zastosuj(v_wynik);
  end if;
  return v_wynik;
end;
$$;
revoke all on function public.umowa_podpisz(bigint, boolean, boolean, boolean, text) from public, anon;
grant execute on function public.umowa_podpisz(bigint, boolean, boolean, boolean, text) to authenticated;

drop function if exists public.umowa_przedluzenie_info_platnosc(bigint);
