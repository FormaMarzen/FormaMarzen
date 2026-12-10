-- Czat klubu: zasady dostępu (RLS) dla czat_wiadomosci i czat_grupy.
-- Przed zmianą: zasada „Dostęp do wiadomości czatu” (ALL, public, true) pozwalała KAŻDEMU – także bez logowania –
-- czytać, zmieniać i usuwać wszystkie wiadomości; grupy mógł tworzyć, zmieniać i usuwać każdy, także niezalogowany.
--
-- Po zmianie (niezalogowani – nic):
--  czat_wiadomosci
--   * odczyt: administrator wszystko; klubowicz – wiadomości, które wysłał albo dostał, oraz wiadomości grup,
--     do których należy (albo które założył),
--   * wysyłanie: tylko jako siebie (do grupy – tylko jako jej członek); wiadomości „Forma Marzeń (System)” (5000)
--     nadal może wysłać aplikacja zalogowanej osoby (rejestracja, polecenia, wyzwania, przypomnienia) –
--     przeniesienie ich na serwer to osobny krok,
--   * zmiana: tylko wiadomości, które widzi; cudzej wiadomości można zmienić wyłącznie „przeczytana” i reakcje,
--     przypięcie – administrator; nadawca, odbiorca, grupa i data wysłania – bez zmian (wyzwalacz),
--   * usuwanie: nadawca albo administrator.
--  czat_grupy
--   * odczyt: zalogowani (lista grup do dołączenia),
--   * tworzenie: tylko jako założyciel = ja (albo administrator),
--   * zmiana: administrator i założyciel – wszystko; pozostali tylko siebie: dołączenie do grupy publicznej
--     (gdy nie jest zablokowany), wyjście, wyciszenie, prośba o dołączenie (wyzwalacz),
--   * usuwanie: administrator albo założyciel.
-- Serwer (płatności, przypomnienia) używa klucza serwera i tych zasad nie podlega.
--
-- Wycofanie: supabase/rollback/20261229090000_czat_zasady_dostepu.sql

-- 1. lista identyfikatorów z pola jsonb (tablica liczb albo tekstów; czasem tekst z tablicą)
create or replace function public.czat_lista_id(p jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v jsonb := p;
begin
  if v is null then
    return '{}'::text[];
  end if;
  if jsonb_typeof(v) = 'string' then
    begin
      v := (v #>> '{}')::jsonb;
    exception when others then
      return '{}'::text[];
    end;
  end if;
  if jsonb_typeof(v) <> 'array' then
    return '{}'::text[];
  end if;
  return coalesce((select array_agg(e #>> '{}') from jsonb_array_elements(v) e where e #>> '{}' is not null), '{}'::text[]);
end;
$$;

-- 2. czy zalogowana osoba należy do grupy (członek albo założyciel)
create or replace function public.czat_czy_w_grupie(p_grupa uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.czat_grupy g
     where g.id = p_grupa
       and (g.tworca_id in (select public.moje_id_klienta())
            or public.czat_lista_id(g.czlonkowie_ids) && array(select x::text from public.moje_id_klienta() x))
  );
$$;
revoke all on function public.czat_czy_w_grupie(uuid) from public, anon;
grant execute on function public.czat_czy_w_grupie(uuid) to authenticated;

-- 3. czat_wiadomosci – zasady
alter table public.czat_wiadomosci enable row level security;
drop policy if exists "Dostęp do wiadomości czatu" on public.czat_wiadomosci;
drop policy if exists "Dostęp do wiadomości" on public.czat_wiadomosci;
drop policy if exists "Wstawianie wiadomości" on public.czat_wiadomosci;
drop policy if exists "Aktualizacja wiadomości" on public.czat_wiadomosci;
drop policy if exists "czat: odczyt swoich i grup" on public.czat_wiadomosci;
drop policy if exists "czat: wysyłanie jako siebie" on public.czat_wiadomosci;
drop policy if exists "czat: zmiana widocznych" on public.czat_wiadomosci;
drop policy if exists "czat: usuwanie swoich" on public.czat_wiadomosci;

create policy "czat: odczyt swoich i grup" on public.czat_wiadomosci
  for select to authenticated
  using (
    (select public.is_admin())
    or nadawca_id in (select public.moje_id_klienta())
    or odbiorca_id in (select public.moje_id_klienta())
    or (grupa_id is not null and public.czat_czy_w_grupie(grupa_id))
  );

create policy "czat: wysyłanie jako siebie" on public.czat_wiadomosci
  for insert to authenticated
  with check (
    (select public.is_admin())
    or (
      (nadawca_id in (select public.moje_id_klienta()) or (nadawca_id = 5000 and grupa_id is null))
      and (grupa_id is null or public.czat_czy_w_grupie(grupa_id))
    )
  );

create policy "czat: zmiana widocznych" on public.czat_wiadomosci
  for update to authenticated
  using (
    (select public.is_admin())
    or nadawca_id in (select public.moje_id_klienta())
    or odbiorca_id in (select public.moje_id_klienta())
    or (grupa_id is not null and public.czat_czy_w_grupie(grupa_id))
  )
  with check (true);

create policy "czat: usuwanie swoich" on public.czat_wiadomosci
  for delete to authenticated
  using ((select public.is_admin()) or nadawca_id in (select public.moje_id_klienta()));

revoke all on table public.czat_wiadomosci from anon;
revoke truncate, references, trigger on table public.czat_wiadomosci from authenticated;

-- strażnik zmian wiadomości (nie dotyczy administratora i serwera)
create or replace function public.czat_wiadomosci_straznik()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nadawca boolean;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or public.is_admin() then
    return new;
  end if;
  if new.nadawca_id is distinct from old.nadawca_id or new.odbiorca_id is distinct from old.odbiorca_id
     or new.grupa_id is distinct from old.grupa_id or new.created_at is distinct from old.created_at
     or new.id is distinct from old.id then
    raise exception 'Nie można zmienić nadawcy, odbiorcy ani grupy wiadomości.' using errcode = '42501';
  end if;
  if new.przypinana is distinct from old.przypinana then
    raise exception 'Przypinać wiadomości może tylko administrator.' using errcode = '42501';
  end if;
  v_nadawca := old.nadawca_id in (select public.moje_id_klienta());
  if not v_nadawca and (
       new.tresc is distinct from old.tresc or new.nadawca_nazwa is distinct from old.nadawca_nazwa
       or new.nadawca_avatar is distinct from old.nadawca_avatar or new.attachment_url is distinct from old.attachment_url
       or new.attachment_type is distinct from old.attachment_type or new.attachment_name is distinct from old.attachment_name
       or new.reply_to_text is distinct from old.reply_to_text or new.reply_to_sender is distinct from old.reply_to_sender
       or new.reply_to_id is distinct from old.reply_to_id) then
    raise exception 'Cudzą wiadomość można tylko oznaczyć jako przeczytaną albo dodać reakcję.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.czat_wiadomosci_straznik() from public, anon, authenticated;
drop trigger if exists czat_wiadomosci_straznik on public.czat_wiadomosci;
create trigger czat_wiadomosci_straznik
  before update on public.czat_wiadomosci
  for each row execute function public.czat_wiadomosci_straznik();

-- 4. czat_grupy – zasady
alter table public.czat_grupy enable row level security;
drop policy if exists "Odczyt grup" on public.czat_grupy;
drop policy if exists "Tworzenie grup" on public.czat_grupy;
drop policy if exists "Aktualizacja grup" on public.czat_grupy;
drop policy if exists "Usuwanie grup" on public.czat_grupy;
drop policy if exists "czat grupy: odczyt zalogowani" on public.czat_grupy;
drop policy if exists "czat grupy: tworzenie jako założyciel" on public.czat_grupy;
drop policy if exists "czat grupy: zmiana" on public.czat_grupy;
drop policy if exists "czat grupy: usuwanie" on public.czat_grupy;

create policy "czat grupy: odczyt zalogowani" on public.czat_grupy
  for select to authenticated using (true);

create policy "czat grupy: tworzenie jako założyciel" on public.czat_grupy
  for insert to authenticated
  with check ((select public.is_admin()) or tworca_id in (select public.moje_id_klienta()));

create policy "czat grupy: zmiana" on public.czat_grupy
  for update to authenticated using (true) with check (true);

create policy "czat grupy: usuwanie" on public.czat_grupy
  for delete to authenticated
  using ((select public.is_admin()) or tworca_id in (select public.moje_id_klienta()));

revoke all on table public.czat_grupy from anon;
revoke truncate, references, trigger on table public.czat_grupy from authenticated;

-- strażnik zmian grupy: kto nie jest administratorem ani założycielem, zmienia tylko siebie
create or replace function public.czat_grupy_straznik()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ja text[];
  stare text[];
  nowe text[];
  dodani text[];
  usunieci text[];
begin
  if coalesce(auth.role(), '') <> 'authenticated' or public.is_admin()
     or old.tworca_id in (select public.moje_id_klienta()) then
    if new.tworca_id is distinct from old.tworca_id and not public.is_admin() then
      raise exception 'Założyciela grupy może zmienić tylko administrator.' using errcode = '42501';
    end if;
    return new;
  end if;

  ja := array(select x::text from public.moje_id_klienta() x);
  if new.id is distinct from old.id or new.nazwa is distinct from old.nazwa or new.tworca_id is distinct from old.tworca_id
     or new.typ is distinct from old.typ or new.ikona is distinct from old.ikona or new.kategoria is distinct from old.kategoria
     or new.created_at is distinct from old.created_at
     or public.czat_lista_id(new.zbanowani_ids) is distinct from public.czat_lista_id(old.zbanowani_ids) then
    raise exception 'Ustawienia grupy zmienia tylko jej założyciel albo administrator.' using errcode = '42501';
  end if;

  -- członkowie: tylko ja (dołączenie do grupy publicznej, gdy nie jestem zablokowany; wyjście)
  stare := public.czat_lista_id(old.czlonkowie_ids);
  nowe := public.czat_lista_id(new.czlonkowie_ids);
  dodani := array(select unnest(nowe) except select unnest(stare));
  usunieci := array(select unnest(stare) except select unnest(nowe));
  if not (dodani <@ ja and usunieci <@ ja) then
    raise exception 'Do grupy możesz dodać albo usunąć tylko siebie.' using errcode = '42501';
  end if;
  if cardinality(dodani) > 0 and (coalesce(old.typ, '') <> 'publiczna' or public.czat_lista_id(old.zbanowani_ids) && ja) then
    raise exception 'Do tej grupy dołącza się na zaproszenie albo po akceptacji prośby.' using errcode = '42501';
  end if;

  -- wyciszenie i prośby o dołączenie: tylko ja
  stare := public.czat_lista_id(old.wyciszeni_ids);
  nowe := public.czat_lista_id(new.wyciszeni_ids);
  if not (array(select unnest(nowe) except select unnest(stare)) <@ ja and array(select unnest(stare) except select unnest(nowe)) <@ ja) then
    raise exception 'Wyciszyć możesz tylko siebie.' using errcode = '42501';
  end if;
  stare := public.czat_lista_id(old.prosby_ids);
  nowe := public.czat_lista_id(new.prosby_ids);
  if not (array(select unnest(nowe) except select unnest(stare)) <@ ja and array(select unnest(stare) except select unnest(nowe)) <@ ja) then
    raise exception 'Prośbę o dołączenie możesz złożyć albo wycofać tylko za siebie.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.czat_grupy_straznik() from public, anon, authenticated;
drop trigger if exists czat_grupy_straznik on public.czat_grupy;
create trigger czat_grupy_straznik
  before update on public.czat_grupy
  for each row execute function public.czat_grupy_straznik();
