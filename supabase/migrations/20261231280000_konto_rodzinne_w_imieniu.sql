-- Konto rodzinne – część 3 (11.12.2026): ślad „X w imieniu Y” przy płatnościach i umowach.
-- Gdy osoba przełączona na cudze konto (część 2) płaci, podpisuje umowę / aneks albo składa wypowiedzenie, baza zapisuje
-- przy tym rekordzie, kto naprawdę działał (kolumna w_imieniu), a w rejestrze konta rodzinnego pojawia się wpis
-- „X w imieniu Y: …” – widzą go obie osoby i administrator.
-- Ślad ustawia wyłącznie baza (z sesji przełączenia) – z przeglądarki nie da się go podać ani zmienić. Serwer aplikacji
-- (klucz serwera: rozpoczęcie płatności online, potwierdzenie z banku) może go przekazać dalej.
-- Ślad nigdy nie blokuje płatności ani podpisu: każdy błąd przy jego zapisie jest pomijany.

alter table public.transakcje add column if not exists w_imieniu jsonb;
alter table public.autopay_transakcje add column if not exists w_imieniu jsonb;
alter table public.umowy add column if not exists w_imieniu jsonb;
alter table public.wydarzenia_umowy add column if not exists w_imieniu jsonb;
alter table public.wydarzenia_aneksy add column if not exists w_imieniu jsonb;
alter table public.umowy_wypowiedzenia add column if not exists w_imieniu jsonb;
-- szybkie odszukanie płatności online rozpoczętej „w imieniu” przy jej potwierdzeniu z banku
create index if not exists autopay_transakcje_w_imieniu on public.autopay_transakcje (user_id) where w_imieniu is not null;

-- kto działa w imieniu kogo w bieżącej sesji (null = zwykła sesja); dla zalogowanych: tylko ich własna sesja
create or replace function public.konto_rodzinne_w_imieniu()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.konta_rodzinne_sesje;
begin
  select * into s from public.konta_rodzinne_sesje x
   where x.session_id = public.konto_rodzinne_id_sesji() and x.zakonczono_at is null;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'powiazanie_id', s.powiazanie_id,
    'kto_id', s.zarzadzajacy_id,
    'kto', public.konto_rodzinne_nazwa(s.zarzadzajacy_id),
    'wlasciciel_id', s.wlasciciel_id,
    'wlasciciel', public.konto_rodzinne_nazwa(s.wlasciciel_id));
end;
$$;
revoke all on function public.konto_rodzinne_w_imieniu() from public, anon, authenticated;
grant execute on function public.konto_rodzinne_w_imieniu() to authenticated;

-- czy zapis robi serwer (klucz serwera, zadania automatyczne, migracje) – tylko on może przekazać gotowy ślad
create or replace function public.konto_rodzinne_zaufany_zapis()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') in ('', 'service_role');
$$;
revoke all on function public.konto_rodzinne_zaufany_zapis() from public, anon, authenticated;

-- wpis „w imieniu” do rejestru konta rodzinnego
create or replace function public.konto_rodzinne_slad(p_w jsonb, p_opis text, p_szczegoly jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.konta_rodzinne;
begin
  if p_w is null then
    return;
  end if;
  select * into r from public.konta_rodzinne k where k.id = (p_w ->> 'powiazanie_id')::bigint;
  if not found then
    return;
  end if;
  perform public.konto_rodzinne_zapisz_rejestr(r, (p_w ->> 'kto_id')::bigint, p_w ->> 'kto', 'w_imieniu',
    left(p_opis, 500), coalesce(p_szczegoly, '{}'::jsonb));
exception when others then
  null;  -- ślad nie może zablokować płatności ani umowy
end;
$$;
revoke all on function public.konto_rodzinne_slad(jsonb, text, jsonb) from public, anon, authenticated;

create or replace function public.konto_rodzinne_kwota(p numeric)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p is null then '' else ' (' || replace(to_char(p, 'FM9999999990.00'), '.', ',') || ' zł)' end;
$$;
revoke all on function public.konto_rodzinne_kwota(numeric) from public, anon, authenticated;

-- transakcje (operacje na koncie: zakupy, portfel, zapisy, wpłaty)
create or replace function public.konto_rodzinne_slad_transakcji()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  begin
    v := public.konto_rodzinne_w_imieniu();
    if v is not null and new.klient_id = (v ->> 'wlasciciel_id')::bigint then
      new.w_imieniu := v;
      perform public.konto_rodzinne_slad(v,
        (v ->> 'kto') || ' w imieniu ' || (v ->> 'wlasciciel') || ': '
          || coalesce(nullif(new.opis, ''), new.typ_operacji, 'operacja na koncie') || public.konto_rodzinne_kwota(new.kwota) || '.',
        jsonb_build_object('tabela', 'transakcje', 'typ_operacji', new.typ_operacji));
    elsif public.konto_rodzinne_zaufany_zapis() then
      -- potwierdzenie płatności online z banku: ślad z płatności rozpoczętej „w imieniu” (numer zamówienia w opisie)
      if new.w_imieniu is null and new.klient_id is not null and coalesce(new.opis, '') <> '' then
        select a.w_imieniu into new.w_imieniu from public.autopay_transakcje a
         where a.user_id = new.klient_id and a.w_imieniu is not null and a.order_id <> '' and strpos(new.opis, a.order_id) > 0
         order by a.id desc limit 1;
      end if;
    else
      new.w_imieniu := null;
    end if;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.konto_rodzinne_slad_transakcji() from public, anon, authenticated;
drop trigger if exists konto_rodzinne_slad on public.transakcje;
create trigger konto_rodzinne_slad before insert on public.transakcje
  for each row execute function public.konto_rodzinne_slad_transakcji();

-- płatności online: rozpoczęcie (ślad z sesji albo od serwera aplikacji) …
create or replace function public.konto_rodzinne_slad_platnosci()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  begin
    v := public.konto_rodzinne_w_imieniu();
    if v is null and public.konto_rodzinne_zaufany_zapis() then
      v := new.w_imieniu;
    end if;
    if v is not null and new.user_id = (v ->> 'wlasciciel_id')::bigint then
      new.w_imieniu := v;
      perform public.konto_rodzinne_slad(v,
        (v ->> 'kto') || ' w imieniu ' || (v ->> 'wlasciciel') || ' rozpoczął(-ęła) płatność online: '
          || coalesce(nullif(new.gateway_response ->> 'opis', ''), new.type, 'płatność') || public.konto_rodzinne_kwota(new.amount) || '.',
        jsonb_build_object('tabela', 'autopay_transakcje', 'order_id', new.order_id));
    else
      new.w_imieniu := null;
    end if;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.konto_rodzinne_slad_platnosci() from public, anon, authenticated;
drop trigger if exists konto_rodzinne_slad on public.autopay_transakcje;
create trigger konto_rodzinne_slad before insert on public.autopay_transakcje
  for each row execute function public.konto_rodzinne_slad_platnosci();

-- … oraz rozliczenie w bazie: operacje zapisane w tej samej transakcji co potwierdzenie płatności dostają jej ślad
create or replace function public.konto_rodzinne_slad_rozliczenia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if new.w_imieniu is not null and new.status is distinct from old.status then
      update public.transakcje t set w_imieniu = new.w_imieniu
       where t.klient_id = new.user_id and t.created_at = now() and t.w_imieniu is null;
    end if;
  exception when others then
    null;
  end;
  return null;
end;
$$;
revoke all on function public.konto_rodzinne_slad_rozliczenia() from public, anon, authenticated;
drop trigger if exists konto_rodzinne_slad_rozliczenia on public.autopay_transakcje;
create trigger konto_rodzinne_slad_rozliczenia after update of status on public.autopay_transakcje
  for each row execute function public.konto_rodzinne_slad_rozliczenia();

-- podpis umowy (karnet), umowy na wydarzenie i aneksu
create or replace function public.konto_rodzinne_slad_podpisu()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
  v_co text;
begin
  begin
    if new.podpisano_at is not null and (tg_op = 'INSERT' or old.podpisano_at is null) then
      v := public.konto_rodzinne_w_imieniu();
      if v is not null then
        new.w_imieniu := v;
        v_co := case tg_table_name
                  when 'umowy' then 'umowę (karnet)'
                  when 'wydarzenia_umowy' then 'umowę na wydarzenie'
                  else 'aneks do umowy na wydarzenie' end;
        perform public.konto_rodzinne_slad(v,
          (v ->> 'kto') || ' podpisał(a) ' || v_co || ' w imieniu ' || (v ->> 'wlasciciel') || '.',
          jsonb_build_object('tabela', tg_table_name, 'id', new.id));
      elsif not public.konto_rodzinne_zaufany_zapis() then
        new.w_imieniu := null;
      end if;
    elsif not public.konto_rodzinne_zaufany_zapis() then
      new.w_imieniu := case when tg_op = 'UPDATE' then old.w_imieniu end;
    end if;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.konto_rodzinne_slad_podpisu() from public, anon, authenticated;
drop trigger if exists konto_rodzinne_slad on public.umowy;
create trigger konto_rodzinne_slad before insert or update on public.umowy
  for each row execute function public.konto_rodzinne_slad_podpisu();
drop trigger if exists konto_rodzinne_slad on public.wydarzenia_umowy;
create trigger konto_rodzinne_slad before insert or update on public.wydarzenia_umowy
  for each row execute function public.konto_rodzinne_slad_podpisu();
drop trigger if exists konto_rodzinne_slad on public.wydarzenia_aneksy;
create trigger konto_rodzinne_slad before insert or update on public.wydarzenia_aneksy
  for each row execute function public.konto_rodzinne_slad_podpisu();

-- wypowiedzenie umowy (złożenie i cofnięcie)
create or replace function public.konto_rodzinne_slad_wypowiedzenia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  begin
    v := public.konto_rodzinne_w_imieniu();
    if tg_op = 'INSERT' then
      if v is not null then
        new.w_imieniu := v;
        perform public.konto_rodzinne_slad(v,
          (v ->> 'kto') || ' złożył(a) wypowiedzenie umowy w imieniu ' || (v ->> 'wlasciciel')
            || coalesce(' (' || nullif(new.nazwa_karnetu, '') || ')', '') || '.',
          jsonb_build_object('tabela', 'umowy_wypowiedzenia'));
      elsif not public.konto_rodzinne_zaufany_zapis() then
        new.w_imieniu := null;
      end if;
    else
      if not public.konto_rodzinne_zaufany_zapis() then
        new.w_imieniu := old.w_imieniu;
      end if;
      if v is not null and new.anulowano_at is not null and old.anulowano_at is null then
        perform public.konto_rodzinne_slad(v,
          (v ->> 'kto') || ' cofnął(-ęła) wypowiedzenie umowy w imieniu ' || (v ->> 'wlasciciel')
            || coalesce(' (' || nullif(new.nazwa_karnetu, '') || ')', '') || '.',
          jsonb_build_object('tabela', 'umowy_wypowiedzenia'));
      end if;
    end if;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.konto_rodzinne_slad_wypowiedzenia() from public, anon, authenticated;
drop trigger if exists konto_rodzinne_slad on public.umowy_wypowiedzenia;
create trigger konto_rodzinne_slad before insert or update on public.umowy_wypowiedzenia
  for each row execute function public.konto_rodzinne_slad_wypowiedzenia();

notify pgrst, 'reload schema';
