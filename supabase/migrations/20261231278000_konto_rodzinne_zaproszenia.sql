-- Konto rodzinne – część 1 (11.12.2026): zaproszenia, akceptacja, zakończenie, administrator, rejestr decyzji.
-- Decyzje właściciela (11.12.2026):
--  * klubowicz w profilu wyszukuje osobę i prosi o dostęp do jej konta (osoba zarządzająca);
--  * druga osoba (właściciel konta) u siebie akceptuje – z oświadczeniem, że przekazuje decydowanie swoim kontem
--    i odpowiada za działania osoby zarządzającej – albo odrzuca; zaproszenie ważne 7 dni;
--  * każda ze stron może w każdej chwili zakończyć powiązanie (właściciel – „wycofaj”, zarządzający – „zrezygnuj”);
--  * wiele osób w obie strony, limit 5 (zaproszenia oczekujące + aktywne) dla każdej osoby w każdą stronę;
--  * administrator widzi powiązania w profilu klienta i może je usunąć;
--  * rejestr decyzji zapisuje baza (nie da się go zmienić ani usunąć), widzą go obie osoby i administrator.
-- Dodatkowo: nie można prosić o dostęp do konta administratora ani trenera (przełączenie dawałoby ich uprawnienia).
-- Przełączanie kont (część 2) i rejestr działań na koncie (część 3) – osobne zmiany.

create table if not exists public.konta_rodzinne (
  id bigint generated always as identity primary key,
  wlasciciel_id bigint not null references public.klienci(id) on delete cascade,     -- konto udostępniane
  zarzadzajacy_id bigint not null references public.klienci(id) on delete cascade,   -- kto dostaje dostęp
  status text not null default 'zaproszenie'
    check (status in ('zaproszenie', 'aktywne', 'odrzucone', 'anulowane', 'wygasle', 'wycofane', 'zrezygnowano', 'usuniete')),
  utworzono_at timestamptz not null default now(),
  wygasa_at timestamptz not null default (now() + interval '7 days'),
  zaakceptowano_at timestamptz,
  zakonczono_at timestamptz,
  check (wlasciciel_id <> zarzadzajacy_id)
);
create unique index if not exists konta_rodzinne_para_otwarta
  on public.konta_rodzinne (wlasciciel_id, zarzadzajacy_id) where status in ('zaproszenie', 'aktywne');
create index if not exists konta_rodzinne_zarzadzajacy on public.konta_rodzinne (zarzadzajacy_id);
alter table public.konta_rodzinne enable row level security;
revoke all on table public.konta_rodzinne from public, anon, authenticated;

-- rejestr decyzji: bez kluczy obcych (zostaje także po usunięciu konta), nazwiska zapamiętane w chwili zdarzenia
create table if not exists public.konta_rodzinne_rejestr (
  id bigint generated always as identity primary key,
  powiazanie_id bigint not null,
  wlasciciel_id bigint,
  zarzadzajacy_id bigint,
  kto_klient_id bigint,
  kto_opis text not null,
  akcja text not null,
  opis text not null,
  szczegoly jsonb not null default '{}'::jsonb,
  utworzono_at timestamptz not null default now()
);
create index if not exists konta_rodzinne_rejestr_powiazanie on public.konta_rodzinne_rejestr (powiazanie_id, utworzono_at);
create index if not exists konta_rodzinne_rejestr_wlasciciel on public.konta_rodzinne_rejestr (wlasciciel_id, utworzono_at);
alter table public.konta_rodzinne_rejestr enable row level security;
revoke all on table public.konta_rodzinne_rejestr from public, anon, authenticated;

create or replace function public.konta_rodzinne_rejestr_niezmienny()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Rejestru konta rodzinnego nie można zmieniać ani usuwać.' using errcode = '42501';
end;
$$;
revoke all on function public.konta_rodzinne_rejestr_niezmienny() from public, anon, authenticated;
drop trigger if exists konta_rodzinne_rejestr_niezmienny on public.konta_rodzinne_rejestr;
create trigger konta_rodzinne_rejestr_niezmienny
  before update or delete on public.konta_rodzinne_rejestr
  for each row execute function public.konta_rodzinne_rejestr_niezmienny();
drop trigger if exists konta_rodzinne_rejestr_niezmienny_truncate on public.konta_rodzinne_rejestr;
create trigger konta_rodzinne_rejestr_niezmienny_truncate
  before truncate on public.konta_rodzinne_rejestr
  for each statement execute function public.konta_rodzinne_rejestr_niezmienny();

-- imię i nazwisko klubowicza
create or replace function public.konto_rodzinne_nazwa(p_klient_id bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(trim(concat_ws(' ', k."Imię", k."Nazwisko")), ''), 'Klubowicz #' || k.id)
    from public.klienci k where k.id = p_klient_id;
$$;
revoke all on function public.konto_rodzinne_nazwa(bigint) from public, anon, authenticated;

-- konto administratora albo trenera (do takiego konta nie można dostać dostępu)
create or replace function public.konto_rodzinne_sluzbowe(p_klient_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_stare text;
  v_admin boolean;
begin
  select lower(trim(coalesce(k."E-mail", ''))) into v_email from public.klienci k where k.id = p_klient_id;
  if coalesce(v_email, '') = '' then
    return false;
  end if;
  if exists (select 1 from public.trenerzy t where lower(trim(coalesce(t.email, ''))) = v_email) then
    return true;
  end if;
  -- is_admin() sprawdza e-mail z tokenu – na chwilę podstawiamy e-mail sprawdzanej osoby
  v_stare := current_setting('request.jwt.claims', true);
  perform set_config('request.jwt.claims', json_build_object('email', v_email)::text, true);
  v_admin := public.is_admin();
  perform set_config('request.jwt.claims', coalesce(v_stare, ''), true);
  return coalesce(v_admin, false);
end;
$$;
revoke all on function public.konto_rodzinne_sluzbowe(bigint) from public, anon, authenticated;

-- wpis do rejestru (tylko z funkcji w bazie)
create or replace function public.konto_rodzinne_zapisz_rejestr(
  p_powiazanie public.konta_rodzinne, p_kto bigint, p_kto_opis text, p_akcja text, p_opis text, p_szczegoly jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.konta_rodzinne_rejestr (powiazanie_id, wlasciciel_id, zarzadzajacy_id, kto_klient_id, kto_opis, akcja, opis, szczegoly)
  values (p_powiazanie.id, p_powiazanie.wlasciciel_id, p_powiazanie.zarzadzajacy_id, p_kto, p_kto_opis, p_akcja, p_opis,
          coalesce(p_szczegoly, '{}'::jsonb));
$$;
revoke all on function public.konto_rodzinne_zapisz_rejestr(public.konta_rodzinne, bigint, text, text, text, jsonb) from public, anon, authenticated;

-- zaproszenia po terminie → „wygasłe” (z wpisem w rejestrze)
create or replace function public.konto_rodzinne_wygas()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.konta_rodzinne;
begin
  for r in
    update public.konta_rodzinne set status = 'wygasle', zakonczono_at = now()
     where status = 'zaproszenie' and wygasa_at <= now()
    returning *
  loop
    perform public.konto_rodzinne_zapisz_rejestr(r, null, 'system', 'wygasle',
      'Prośba o dostęp wygasła po 7 dniach bez odpowiedzi.');
  end loop;
end;
$$;
revoke all on function public.konto_rodzinne_wygas() from public, anon, authenticated;

-- wyszukiwarka osób (imię i nazwisko; bez mnie, administratora i trenerów)
create or replace function public.konto_rodzinne_szukaj(p_tekst text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ja bigint;
  v_tekst text := lower(trim(coalesce(p_tekst, '')));
  v_wynik jsonb := '[]'::jsonb;
  r record;
begin
  select min(x) into v_ja from public.moje_id_klienta() x;
  if v_ja is null or length(v_tekst) < 3 then
    return v_wynik;
  end if;
  for r in
    select k.id, k."Imię" as imie, k."Nazwisko" as nazwisko, k."avatarUrl" as avatar
      from public.klienci k
     where k.id <> v_ja
       and lower(concat_ws(' ', k."Imię", k."Nazwisko")) like '%' || replace(replace(v_tekst, '%', ''), '_', '') || '%'
     order by k."Nazwisko", k."Imię", k.id
     limit 30
  loop
    if not public.konto_rodzinne_sluzbowe(r.id) then
      v_wynik := v_wynik || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'id', r.id, 'imie', r.imie, 'nazwisko', r.nazwisko, 'avatarUrl', r.avatar)));
    end if;
    exit when jsonb_array_length(v_wynik) >= 10;
  end loop;
  return v_wynik;
end;
$$;
revoke all on function public.konto_rodzinne_szukaj(text) from public, anon, authenticated;
grant execute on function public.konto_rodzinne_szukaj(text) to authenticated;

-- prośba o dostęp do konta innej osoby
create or replace function public.konto_rodzinne_popros(p_wlasciciel_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ja bigint;
  r public.konta_rodzinne;
begin
  select min(x) into v_ja from public.moje_id_klienta() x;
  if v_ja is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono Twojego profilu klubowicza.');
  end if;
  perform public.konto_rodzinne_wygas();
  if p_wlasciciel_id is null or p_wlasciciel_id = v_ja then
    return jsonb_build_object('ok', false, 'powod', 'Wybierz inną osobę niż Ty.');
  end if;
  if not exists (select 1 from public.klienci k where k.id = p_wlasciciel_id) then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono tej osoby.');
  end if;
  if public.konto_rodzinne_sluzbowe(p_wlasciciel_id) then
    return jsonb_build_object('ok', false, 'powod', 'Nie można prosić o dostęp do konta administratora ani trenera.');
  end if;
  -- blokada równoczesnych próśb tej samej pary
  perform pg_advisory_xact_lock(hashtextextended('konto_rodzinne:' || least(v_ja, p_wlasciciel_id) || ':' || greatest(v_ja, p_wlasciciel_id), 0));
  if exists (select 1 from public.konta_rodzinne k
              where k.wlasciciel_id = p_wlasciciel_id and k.zarzadzajacy_id = v_ja and k.status = 'aktywne') then
    return jsonb_build_object('ok', false, 'powod', 'Masz już dostęp do konta tej osoby.');
  end if;
  if exists (select 1 from public.konta_rodzinne k
              where k.wlasciciel_id = p_wlasciciel_id and k.zarzadzajacy_id = v_ja and k.status = 'zaproszenie') then
    return jsonb_build_object('ok', false, 'powod', 'Prośba do tej osoby już czeka na odpowiedź.');
  end if;
  if (select count(*) from public.konta_rodzinne k
       where k.zarzadzajacy_id = v_ja and k.status in ('zaproszenie', 'aktywne')) >= 5 then
    return jsonb_build_object('ok', false, 'powod', 'Możesz mieć dostęp najwyżej do 5 kont (razem z prośbami czekającymi na odpowiedź).');
  end if;
  if (select count(*) from public.konta_rodzinne k
       where k.wlasciciel_id = p_wlasciciel_id and k.status in ('zaproszenie', 'aktywne')) >= 5 then
    return jsonb_build_object('ok', false, 'powod', 'Do konta tej osoby dostęp ma już (albo o niego prosi) 5 osób.');
  end if;
  insert into public.konta_rodzinne (wlasciciel_id, zarzadzajacy_id) values (p_wlasciciel_id, v_ja) returning * into r;
  perform public.konto_rodzinne_zapisz_rejestr(r, v_ja, public.konto_rodzinne_nazwa(v_ja), 'prosba',
    public.konto_rodzinne_nazwa(v_ja) || ' prosi o dostęp do konta ' || public.konto_rodzinne_nazwa(p_wlasciciel_id) || '.');
  return jsonb_build_object('ok', true, 'id', r.id, 'wygasa_at', r.wygasa_at);
end;
$$;
revoke all on function public.konto_rodzinne_popros(bigint) from public, anon, authenticated;
grant execute on function public.konto_rodzinne_popros(bigint) to authenticated;

-- odpowiedź właściciela konta: akceptacja (z oświadczeniem) albo odrzucenie
create or replace function public.konto_rodzinne_odpowiedz(p_id bigint, p_akceptuj boolean, p_oswiadczenie boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ja bigint;
  r public.konta_rodzinne;
begin
  select min(x) into v_ja from public.moje_id_klienta() x;
  if v_ja is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono Twojego profilu klubowicza.');
  end if;
  perform public.konto_rodzinne_wygas();
  select * into r from public.konta_rodzinne k
   where k.id = p_id and k.wlasciciel_id in (select public.moje_id_klienta()) for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono tej prośby.');
  end if;
  if r.status <> 'zaproszenie' then
    return jsonb_build_object('ok', false, 'powod', case r.status
      when 'wygasle' then 'Prośba wygasła (minęło 7 dni). Osoba może poprosić ponownie.'
      when 'anulowane' then 'Osoba wycofała swoją prośbę.'
      else 'Na tę prośbę już odpowiedziano.' end);
  end if;
  if coalesce(p_akceptuj, false) then
    if not coalesce(p_oswiadczenie, false) then
      return jsonb_build_object('ok', false, 'powod', 'Aby dać dostęp, potwierdź oświadczenie.');
    end if;
    if public.konto_rodzinne_sluzbowe(r.wlasciciel_id) then
      return jsonb_build_object('ok', false, 'powod', 'Do konta administratora ani trenera nie można dać dostępu.');
    end if;
    update public.konta_rodzinne set status = 'aktywne', zaakceptowano_at = now() where id = r.id returning * into r;
    perform public.konto_rodzinne_zapisz_rejestr(r, r.wlasciciel_id, public.konto_rodzinne_nazwa(r.wlasciciel_id), 'akceptacja',
      public.konto_rodzinne_nazwa(r.wlasciciel_id) || ' dał(a) dostęp do swojego konta osobie ' || public.konto_rodzinne_nazwa(r.zarzadzajacy_id)
      || ' i oświadczył(a), że przekazuje jej decydowanie swoim kontem oraz odpowiada za jej działania na tym koncie.',
      jsonb_build_object('oswiadczenie', true));
  else
    update public.konta_rodzinne set status = 'odrzucone', zakonczono_at = now() where id = r.id returning * into r;
    perform public.konto_rodzinne_zapisz_rejestr(r, r.wlasciciel_id, public.konto_rodzinne_nazwa(r.wlasciciel_id), 'odrzucenie',
      public.konto_rodzinne_nazwa(r.wlasciciel_id) || ' odrzucił(a) prośbę o dostęp osoby ' || public.konto_rodzinne_nazwa(r.zarzadzajacy_id) || '.');
  end if;
  return jsonb_build_object('ok', true, 'status', r.status);
end;
$$;
revoke all on function public.konto_rodzinne_odpowiedz(bigint, boolean, boolean) from public, anon, authenticated;
grant execute on function public.konto_rodzinne_odpowiedz(bigint, boolean, boolean) to authenticated;

-- zakończenie przez jedną ze stron: właściciel wycofuje dostęp, zarządzający rezygnuje albo anuluje prośbę
create or replace function public.konto_rodzinne_zakoncz(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ja bigint[];
  r public.konta_rodzinne;
  v_status text;
  v_kto bigint;
  v_opis text;
begin
  v_ja := array(select public.moje_id_klienta());
  if cardinality(v_ja) = 0 then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono Twojego profilu klubowicza.');
  end if;
  perform public.konto_rodzinne_wygas();
  select * into r from public.konta_rodzinne k
   where k.id = p_id and (k.wlasciciel_id = any (v_ja) or k.zarzadzajacy_id = any (v_ja)) for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono tego powiązania.');
  end if;
  if r.status not in ('zaproszenie', 'aktywne') then
    return jsonb_build_object('ok', false, 'powod', 'To powiązanie jest już zakończone.');
  end if;
  if r.wlasciciel_id = any (v_ja) then
    v_kto := r.wlasciciel_id;
    if r.status = 'zaproszenie' then
      v_status := 'odrzucone';
      v_opis := public.konto_rodzinne_nazwa(r.wlasciciel_id) || ' odrzucił(a) prośbę o dostęp osoby ' || public.konto_rodzinne_nazwa(r.zarzadzajacy_id) || '.';
    else
      v_status := 'wycofane';
      v_opis := public.konto_rodzinne_nazwa(r.wlasciciel_id) || ' wycofał(a) dostęp do swojego konta osobie ' || public.konto_rodzinne_nazwa(r.zarzadzajacy_id) || '.';
    end if;
  else
    v_kto := r.zarzadzajacy_id;
    if r.status = 'zaproszenie' then
      v_status := 'anulowane';
      v_opis := public.konto_rodzinne_nazwa(r.zarzadzajacy_id) || ' anulował(a) prośbę o dostęp do konta ' || public.konto_rodzinne_nazwa(r.wlasciciel_id) || '.';
    else
      v_status := 'zrezygnowano';
      v_opis := public.konto_rodzinne_nazwa(r.zarzadzajacy_id) || ' zrezygnował(a) z dostępu do konta ' || public.konto_rodzinne_nazwa(r.wlasciciel_id) || '.';
    end if;
  end if;
  update public.konta_rodzinne set status = v_status, zakonczono_at = now() where id = r.id returning * into r;
  perform public.konto_rodzinne_zapisz_rejestr(r, v_kto, public.konto_rodzinne_nazwa(v_kto),
    case v_status when 'odrzucone' then 'odrzucenie' when 'wycofane' then 'wycofanie' when 'anulowane' then 'anulowanie' else 'rezygnacja' end,
    v_opis);
  return jsonb_build_object('ok', true, 'status', r.status);
end;
$$;
revoke all on function public.konto_rodzinne_zakoncz(bigint) from public, anon, authenticated;
grant execute on function public.konto_rodzinne_zakoncz(bigint) to authenticated;

-- opis powiązania (dla list)
create or replace function public.konto_rodzinne_opis(p public.konta_rodzinne, p_druga bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id,
    'status', p.status,
    'utworzono_at', p.utworzono_at,
    'wygasa_at', p.wygasa_at,
    'zaakceptowano_at', p.zaakceptowano_at,
    'zakonczono_at', p.zakonczono_at,
    'osoba', (select jsonb_strip_nulls(jsonb_build_object('id', k.id, 'imie', k."Imię", 'nazwisko', k."Nazwisko", 'avatarUrl', k."avatarUrl"))
                from public.klienci k where k.id = p_druga));
$$;
revoke all on function public.konto_rodzinne_opis(public.konta_rodzinne, bigint) from public, anon, authenticated;

-- moje powiązania: kto ma dostęp do mojego konta i do czyich kont mam dostęp (otwarte + 10 ostatnich zakończonych)
create or replace function public.konto_rodzinne_moje()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ja bigint;
begin
  select min(x) into v_ja from public.moje_id_klienta() x;
  if v_ja is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono Twojego profilu klubowicza.');
  end if;
  perform public.konto_rodzinne_wygas();
  return jsonb_build_object(
    'ok', true,
    'ja', v_ja,
    'moje_konto', coalesce((select jsonb_agg(public.konto_rodzinne_opis(k, k.zarzadzajacy_id) order by k.status <> 'zaproszenie', k.status <> 'aktywne', k.utworzono_at desc)
                              from public.konta_rodzinne k
                             where k.wlasciciel_id = v_ja
                               and (k.status in ('zaproszenie', 'aktywne') or k.id in (
                                     select z.id from public.konta_rodzinne z where z.wlasciciel_id = v_ja and z.status not in ('zaproszenie', 'aktywne')
                                      order by z.zakonczono_at desc nulls last limit 10))), '[]'::jsonb),
    'zarzadzam', coalesce((select jsonb_agg(public.konto_rodzinne_opis(k, k.wlasciciel_id) order by k.status <> 'aktywne', k.status <> 'zaproszenie', k.utworzono_at desc)
                             from public.konta_rodzinne k
                            where k.zarzadzajacy_id = v_ja
                              and (k.status in ('zaproszenie', 'aktywne') or k.id in (
                                    select z.id from public.konta_rodzinne z where z.zarzadzajacy_id = v_ja and z.status not in ('zaproszenie', 'aktywne')
                                     order by z.zakonczono_at desc nulls last limit 10))), '[]'::jsonb),
    'sluzbowe', public.konto_rodzinne_sluzbowe(v_ja));
end;
$$;
revoke all on function public.konto_rodzinne_moje() from public, anon, authenticated;
grant execute on function public.konto_rodzinne_moje() to authenticated;

-- rejestr: osoby z powiązania i administrator; bez p_id – cały rejestr mojego konta (albo wybranego klienta u administratora)
create or replace function public.konto_rodzinne_rejestr(p_id bigint default null, p_klient_id bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ja bigint[];
  v_admin boolean := public.is_admin();
begin
  v_ja := array(select public.moje_id_klienta());
  if not v_admin and cardinality(v_ja) = 0 then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'powiazanie_id', r.powiazanie_id, 'akcja', r.akcja, 'opis', r.opis,
             'kto', r.kto_opis, 'utworzono_at', r.utworzono_at) order by r.utworzono_at desc, r.id desc)
      from (select * from public.konta_rodzinne_rejestr x
             where (p_id is null or x.powiazanie_id = p_id)
               and (p_klient_id is null or x.wlasciciel_id = p_klient_id or x.zarzadzajacy_id = p_klient_id)
               and (v_admin or x.wlasciciel_id = any (v_ja) or x.zarzadzajacy_id = any (v_ja))
             order by x.utworzono_at desc, x.id desc
             limit 200) r), '[]'::jsonb);
end;
$$;
revoke all on function public.konto_rodzinne_rejestr(bigint, bigint) from public, anon, authenticated;
grant execute on function public.konto_rodzinne_rejestr(bigint, bigint) to authenticated;

-- administrator: powiązania wybranego klienta (w obie strony)
create or replace function public.konto_rodzinne_admin(p_klient_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Tylko administrator.');
  end if;
  perform public.konto_rodzinne_wygas();
  return jsonb_build_object(
    'ok', true,
    'moje_konto', coalesce((select jsonb_agg(public.konto_rodzinne_opis(k, k.zarzadzajacy_id) order by k.status not in ('zaproszenie', 'aktywne'), k.utworzono_at desc)
                              from public.konta_rodzinne k where k.wlasciciel_id = p_klient_id), '[]'::jsonb),
    'zarzadzam', coalesce((select jsonb_agg(public.konto_rodzinne_opis(k, k.wlasciciel_id) order by k.status not in ('zaproszenie', 'aktywne'), k.utworzono_at desc)
                             from public.konta_rodzinne k where k.zarzadzajacy_id = p_klient_id), '[]'::jsonb));
end;
$$;
revoke all on function public.konto_rodzinne_admin(bigint) from public, anon, authenticated;
grant execute on function public.konto_rodzinne_admin(bigint) to authenticated;

-- administrator usuwa powiązanie (status „usunięte”, wpis w rejestrze)
create or replace function public.konto_rodzinne_admin_usun(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.konta_rodzinne;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Tylko administrator.');
  end if;
  select * into r from public.konta_rodzinne k where k.id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono tego powiązania.');
  end if;
  if r.status not in ('zaproszenie', 'aktywne') then
    return jsonb_build_object('ok', false, 'powod', 'To powiązanie jest już zakończone.');
  end if;
  update public.konta_rodzinne set status = 'usuniete', zakonczono_at = now() where id = r.id returning * into r;
  perform public.konto_rodzinne_zapisz_rejestr(r, null, 'Administrator', 'usuniecie',
    'Administrator usunął powiązanie: ' || public.konto_rodzinne_nazwa(r.zarzadzajacy_id) || ' → konto ' || public.konto_rodzinne_nazwa(r.wlasciciel_id) || '.');
  return jsonb_build_object('ok', true, 'status', r.status);
end;
$$;
revoke all on function public.konto_rodzinne_admin_usun(bigint) from public, anon, authenticated;
grant execute on function public.konto_rodzinne_admin_usun(bigint) to authenticated;
