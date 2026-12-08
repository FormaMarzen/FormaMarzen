-- Obecności: przypomnienie dla trenera wysyła serwer (decyzje właściciela z 05.12 i 08.12.2026).
--  * raz, 15 minut po końcu zajęć, tylko gdy obecność nie jest sprawdzona (ktoś z listy głównej – status 'zapisany' –
--    nie ma zaznaczonego „obecny” ani „nieobecny”); zajęcia bez uczestników, odwołane i usunięte – pomijane,
--  * bez przypomnienia przed zajęciami i bez podsumowania dnia (decyzja 08.12.2026),
--  * administrator nie dostaje przypomnień (także jako prowadzący),
--  * kanał: wiadomość w czacie (nadawca 5000 „Forma Marzeń (System)”) + push przez /api/obecnosci.
-- Wcześniej przypomnienia wysyłała przeglądarka (tylko przy otwartej aplikacji), a wiadomość w czacie nie zapisywała się
-- wcale (nieistniejące kolumny) – ten mechanizm usuwa ta sama zmiana w aplikacji.
--
--  * obecnosci_przypomnienia            – dziennik wysłanych przypomnień (każde zajęcia najwyżej raz), tylko serwer,
--  * obecnosci_przypomnienia_do_wyslania(teraz) – podgląd: zajęcia dzisiejsze, 15 min–3 h po końcu, niesprawdzone,
--  * obecnosci_przypomnienia_wyslij(teraz)       – wpis w dzienniku + wiadomość w czacie + prośba o push,
--  * pg_cron „obecnosci-przypomnienia” – co minutę.
-- Cofnięcie: supabase/rollback/20261215090000_obecnosci_przypomnienia.sql

create table if not exists public.obecnosci_przypomnienia (
  klucz text primary key,
  zajecia_id text not null,
  data date not null,
  trener_klient_id bigint not null,
  tytul text not null,
  tresc text not null,
  created_at timestamptz not null default now(),
  push_at timestamptz
);
alter table public.obecnosci_przypomnienia enable row level security;
revoke all on table public.obecnosci_przypomnienia from anon, authenticated;

-- 1. Podgląd: komu i o jakich zajęciach przypomnieć
create or replace function public.obecnosci_przypomnienia_do_wyslania(p_teraz timestamptz default now())
returns table (klucz text, zajecia_id text, data date, tytul text, start text, koniec text, trener text,
               trener_klient_id bigint, zapisanych integer, oznaczonych integer)
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_d date := (p_teraz at time zone 'Europe/Warsaw')::date;
  v_t timestamp := (p_teraz at time zone 'Europe/Warsaw');
  -- administrator (jak w is_admin) – bez przypomnień
  v_admin constant text[] := array['maciejklaput@gmail.com', 'maciejklaput@icloud.com'];
  r record;
  z jsonb;
  v_hm text;
  v_hm_k text;
  v_st timestamp;
  v_en timestamp;
  v_tr text;
  v_kid bigint;
  v_n integer;
  v_o integer;
begin
  for r in
    select g.id::text as id from public.grafik_zajec g where not coalesce(g."is-usuniete", false)
    union all
    select 'j_' || j.id from public.zajecia_jednorazowe j
     where j.display_date in (to_char(v_d, 'DD/MM'), extract(day from v_d)::integer || '/' || extract(month from v_d)::integer)
  loop
    -- zajęcia tego dnia jak w grafiku (nadpisania, odwołania, dni wydarzeń klubu)
    z := public.automat_zajecia(r.id, v_d);
    continue when z is null or coalesce((z ->> 'odwolane')::boolean, false);
    v_hm := substring(coalesce(z ->> 'start', '') from '^(?:[01]?[0-9]|2[0-3]):[0-5][0-9]');
    continue when v_hm is null;
    v_hm_k := substring(coalesce(z ->> 'end', '') from '^(?:[01]?[0-9]|2[0-3]):[0-5][0-9]');
    v_st := v_d + v_hm::time;
    v_en := greatest(v_st, v_d + coalesce(v_hm_k, v_hm)::time);
    continue when v_t < v_en + interval '15 minutes' or v_t >= v_en + interval '3 hours';
    continue when exists (select 1 from public.obecnosci_przypomnienia p where p.klucz = r.id || '_' || v_d::text);

    v_tr := lower(regexp_replace(trim(coalesce(z ->> 'trainer', '')), '\s+', ' ', 'g'));
    continue when v_tr = '';
    v_kid := null;
    select k.id into v_kid
      from public.trenerzy t
      join public.klienci k on lower(trim(k."E-mail")) = lower(trim(t.email))
     where coalesce(t.email, '') <> '' and lower(trim(t.email)) <> all (v_admin)
       and lower(regexp_replace(trim(t.imie_nazwisko), '\s+', ' ', 'g')) = v_tr
     order by k.id
     limit 1;
    continue when v_kid is null;

    select count(distinct zz.klient_id)::integer,
           (count(distinct zz.klient_id) filter (where coalesce(zz.obecny, false) or coalesce(zz.nieobecny, false)))::integer
      into v_n, v_o
      from public.zapisy_zajec zz
     where zz.status = 'zapisany'
       and zz.class_key = any (array(select jsonb_array_elements_text(z -> 'klucze')));
    continue when coalesce(v_n, 0) = 0 or v_o >= v_n;

    klucz := r.id || '_' || v_d::text;
    zajecia_id := r.id;
    data := v_d;
    tytul := coalesce(nullif(z ->> 'tytul', ''), 'Zajęcia');
    start := v_hm;
    koniec := coalesce(v_hm_k, '');
    trener := z ->> 'trainer';
    trener_klient_id := v_kid;
    zapisanych := v_n;
    oznaczonych := v_o;
    return next;
  end loop;
end;
$$;
revoke all on function public.obecnosci_przypomnienia_do_wyslania(timestamptz) from public, anon, authenticated;

-- 2. Wysyłka: dziennik (najwyżej raz na zajęcia), wiadomość w czacie, push przez aplikację
create or replace function public.obecnosci_przypomnienia_wyslij(p_teraz timestamptz default now())
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  r record;
  v_klucze text[] := '{}';
  v_imie text;
  v_godz text;
  v_push text;
  v_tok text;
begin
  for r in select * from public.obecnosci_przypomnienia_do_wyslania(p_teraz) loop
    v_godz := r.start || case when r.koniec <> '' then '–' || r.koniec else '' end;
    v_push := 'Zajęcia ' || r.tytul || ' (' || v_godz || ') się skończyły. Oznaczono ' || r.oznaczonych || ' z '
              || r.zapisanych || ' osób – zaznacz obecność.';
    insert into public.obecnosci_przypomnienia (klucz, zajecia_id, data, trener_klient_id, tytul, tresc)
    values (r.klucz, r.zajecia_id, r.data, r.trener_klient_id, 'Nie sprawdzono obecności: ' || r.tytul, v_push)
    on conflict on constraint obecnosci_przypomnienia_pkey do nothing;
    continue when not found;

    select coalesce(nullif(trim(c."Imię"), ''), r.trener) into v_imie from public.klienci c where c.id = r.trener_klient_id;
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, r.trener_klient_id, null,
            'Cześć ' || coalesce(v_imie, '') || '! Zajęcia ' || r.tytul || ' (' || to_char(r.data, 'DD.MM') || ', ' || v_godz
            || ') już się skończyły, a obecność nie jest sprawdzona: oznaczono ' || r.oznaczonych || ' z ' || r.zapisanych
            || ' osób. Zaznacz „obecny” albo „nieobecny” przy każdej osobie – zajęcia znajdziesz na stronie głównej'
            || ' w tabeli „Nie sprawdzono obecności”. [REMINDER_PO_ZAJECIACH_' || r.klucz || ']',
            false, false, '{}'::jsonb);
    v_klucze := v_klucze || r.klucz;
  end loop;

  -- dziennik krótko: przypomnienia starsze niż 60 dni nie są już potrzebne
  delete from public.obecnosci_przypomnienia p where p.created_at < now() - interval '60 days';

  if coalesce(array_length(v_klucze, 1), 0) > 0 and exists (select 1 from pg_extension where extname = 'pg_net') then
    v_tok := (select decrypted_secret from vault.decrypted_secrets where name = 'automaty_token' limit 1);
    if v_tok is not null then
      perform net.http_post(
        url := 'https://forma-marzen.vercel.app/api/obecnosci',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-automaty-token', v_tok),
        body := jsonb_build_object('klucze', to_jsonb(v_klucze)),
        timeout_milliseconds := 60000
      );
    end if;
  end if;
  return coalesce(array_length(v_klucze, 1), 0);
end;
$$;
revoke all on function public.obecnosci_przypomnienia_wyslij(timestamptz) from public, anon, authenticated;

-- 3. Harmonogram co minutę (tylko tam, gdzie jest pg_cron – na produkcji)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('obecnosci-przypomnienia') where exists (select 1 from cron.job where jobname = 'obecnosci-przypomnienia');
    perform cron.schedule('obecnosci-przypomnienia', '* * * * *', 'select public.obecnosci_przypomnienia_wyslij();');
  end if;
end $$;
