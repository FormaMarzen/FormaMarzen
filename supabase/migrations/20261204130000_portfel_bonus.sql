-- Portfel klubowicza: własne środki + bonus (04.12.2026)
--
-- Zasady (ustalone z właścicielem):
--  * Portfel to suma: własne pieniądze (doładowania, gotówka, zwroty) + bonus (nagrody od klubu, np. „+20 PLN” z „Twojego bonusu”).
--  * Własne pieniądze nigdy nie kasują się same.
--  * Bonus wygasa, gdy klubowicz traci ciągłość karnetu i karnet znika z profilu (razem z rabatem za ciągłość).
--  * Płacenie portfelem najpierw zużywa bonus, potem własne pieniądze.
--  * Bonus nie może przekroczyć stanu portfela (nie tworzy długu).
--
-- Kolumny:
--  "Portfel" (tekst, np. „12.50 PLN”) i portfel (liczba) – ta sama kwota (suma). Do dziś część aplikacji zapisywała
--  tylko jedną z nich i potrafiły się rozjechać. Wyzwalacz poniżej pilnuje, żeby zawsze były równe.
--  portfel_bonus – część sumy, która jest bonusem. Zmienia ją wyłącznie baza (funkcja portfel_zmien_admin
--  i wyzwalacz); bezpośredni zapis z aplikacji jest ignorowany.

alter table public.klienci add column if not exists portfel_bonus numeric(10,2) not null default 0;

-- Bezpieczne odczytanie kwoty z tekstu („12.50 PLN”, „-4,00 zł”) – przy błędzie null
create or replace function public.portfel_liczba(t text)
returns numeric
language plpgsql
immutable
set search_path to ''
as $$
declare
  s text;
begin
  s := replace(regexp_replace(coalesce(t, ''), '[^0-9.,-]', '', 'g'), ',', '.');
  if s = '' then
    return null;
  end if;
  return round(s::numeric, 2);
exception when others then
  return null;
end;
$$;

create or replace function public.portfel_tekst(n numeric)
returns text
language sql
immutable
set search_path to ''
as $$
  select to_char(round(coalesce(n, 0), 2), 'FM999999990.00') || ' PLN';
$$;

-- Wyzwalacz: zgodność "Portfel"/portfel, bonus zużywany jako pierwszy, wygaśnięcie bonusu przy utracie ciągłości
create or replace function public.klienci_portfel_synchronizuj()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  reczny boolean := coalesce(current_setting('app.portfel_reczny', true), '') = 'tak';
  zm_tekst boolean;
  zm_liczba boolean;
  stary numeric := 0;
  nowy numeric := 0;
  bonus numeric := 0;
  wygasa numeric := 0;
  ustaw boolean := false;
  stracona_nowa boolean;
  stracona_stara boolean;
  pusto_nowe boolean;
  pusto_stare boolean;
begin
  if tg_op = 'INSERT' then
    nowy := coalesce(public.portfel_liczba(new."Portfel"), new.portfel, 0);
    bonus := case when reczny then coalesce(new.portfel_bonus, 0) else 0 end;
    ustaw := true;
  else
    zm_tekst := new."Portfel" is distinct from old."Portfel";
    zm_liczba := new.portfel is distinct from old.portfel;

    if zm_tekst and not zm_liczba then
      stary := coalesce(public.portfel_liczba(old."Portfel"), old.portfel, 0);
      nowy := coalesce(public.portfel_liczba(new."Portfel"), 0);
      ustaw := true;
    elsif zm_liczba and not zm_tekst then
      stary := coalesce(old.portfel, public.portfel_liczba(old."Portfel"), 0);
      nowy := coalesce(new.portfel, 0);
      ustaw := true;
    elsif zm_liczba and zm_tekst then
      stary := coalesce(public.portfel_liczba(old."Portfel"), old.portfel, 0);
      nowy := coalesce(new.portfel, public.portfel_liczba(new."Portfel"), 0);
      ustaw := true;
    else
      -- portfel bez zmian: nie ruszamy kwot (stare niezgodności wyrównuje jednorazowo ta migracja, niżej)
      stary := coalesce(public.portfel_liczba(old."Portfel"), old.portfel, 0);
      nowy := stary;
    end if;

    if reczny then
      bonus := coalesce(new.portfel_bonus, 0);
    else
      bonus := coalesce(old.portfel_bonus, 0);
      -- wydatek z portfela: najpierw schodzi bonus
      if nowy < stary then
        bonus := greatest(0, bonus - (stary - nowy));
      end if;
      -- utrata ciągłości karnetu: bonus wygasa, gdy ciągłość jest przerwana I w profilu nie ma już żadnego karnetu
      -- (oba warunki naraz chronią bonus przed przypadkowym przełączeniem samego znacznika)
      stracona_nowa := coalesce(new."hasLostContinuity", false) or coalesce(new.has_lost_continuity, false);
      stracona_stara := coalesce(old."hasLostContinuity", false) or coalesce(old.has_lost_continuity, false);
      pusto_nowe := case when jsonb_typeof(new."karnetyKlubowicza") = 'array' then jsonb_array_length(new."karnetyKlubowicza") = 0 else true end;
      pusto_stare := case when jsonb_typeof(old."karnetyKlubowicza") = 'array' then jsonb_array_length(old."karnetyKlubowicza") = 0 else true end;
      if bonus > 0 and stracona_nowa and pusto_nowe and (not stracona_stara or not pusto_stare) then
        wygasa := least(bonus, greatest(nowy, 0));
        nowy := nowy - wygasa;
        bonus := 0;
        ustaw := ustaw or wygasa > 0;
        if wygasa > 0 then
          insert into public.transakcje (klient_id, typ_operacji, kwota, opis)
          values (new.id, 'bonus_wygasl', -wygasa,
                  'Wygaśnięcie bonusu w portfelu (' || public.portfel_tekst(wygasa) || ') – utrata ciągłości karnetu');
        end if;
      end if;
    end if;
  end if;

  bonus := least(greatest(coalesce(bonus, 0), 0), greatest(nowy, 0));
  new.portfel_bonus := round(bonus, 2);
  if ustaw then
    new.portfel := round(nowy, 2);
    new."Portfel" := public.portfel_tekst(nowy);
  end if;
  return new;
end;
$$;

-- Jednorazowe wyrównanie starych niezgodności (przed włączeniem wyzwalacza): pole liczbowe przyjmuje kwotę
-- z pola tekstowego – to ją widzieli klubowicz i administrator, a historia transakcji potwierdziła ją
-- u wszystkich 5 osób z niezgodnością na 04.12.2026 (np. dług spłacony przez Autopay, który zapisał tylko tekst).
update public.klienci
   set portfel = public.portfel_liczba("Portfel")
 where public.portfel_liczba("Portfel") is not null
   and portfel is distinct from public.portfel_liczba("Portfel");

drop trigger if exists klienci_portfel_synchronizuj_trg on public.klienci;
create trigger klienci_portfel_synchronizuj_trg
  before insert or update on public.klienci
  for each row execute function public.klienci_portfel_synchronizuj();

-- Zmiana portfela przez administratora z wyborem rodzaju:
--   p_rodzaj = 'doladowanie' – własne pieniądze (gotówka, przelew, zwrot); ujemna kwota = odpis z własnych środków
--   p_rodzaj = 'bonus'       – bonus od klubu; ujemna kwota = odjęcie z bonusu (najwyżej tyle, ile bonusu jest)
create or replace function public.portfel_zmien_admin(p_klient_id bigint, p_kwota numeric, p_rodzaj text, p_opis text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  k record;
  razem numeric;
  bonus numeric;
  zmiana numeric;
  opis text;
begin
  if not public.is_admin() then
    raise exception 'Brak uprawnień';
  end if;
  if p_kwota is null or round(p_kwota, 2) = 0 then
    raise exception 'Podaj kwotę różną od zera';
  end if;
  if p_rodzaj is null or p_rodzaj not in ('doladowanie', 'bonus') then
    raise exception 'Wybierz rodzaj: doładowanie albo bonus';
  end if;

  select id, "Portfel", portfel, portfel_bonus into k from public.klienci where id = p_klient_id for update;
  if not found then
    raise exception 'Nie znaleziono klubowicza';
  end if;

  razem := coalesce(public.portfel_liczba(k."Portfel"), k.portfel, 0);
  bonus := coalesce(k.portfel_bonus, 0);
  zmiana := round(p_kwota, 2);

  if p_rodzaj = 'bonus' then
    if zmiana < 0 then
      zmiana := -least(bonus, -zmiana);
      if zmiana = 0 then
        raise exception 'Ten klubowicz nie ma bonusu do odjęcia';
      end if;
    end if;
    bonus := bonus + zmiana;
  end if;
  razem := razem + zmiana;

  perform set_config('app.portfel_reczny', 'tak', true);
  update public.klienci
     set portfel = round(razem, 2),
         "Portfel" = public.portfel_tekst(razem),
         portfel_bonus = round(least(greatest(bonus, 0), greatest(razem, 0)), 2)
   where id = p_klient_id;
  perform set_config('app.portfel_reczny', '', true);

  opis := coalesce(nullif(trim(p_opis), ''),
    case
      when p_rodzaj = 'bonus' and zmiana > 0 then 'Bonus do portfela'
      when p_rodzaj = 'bonus' then 'Odjęcie bonusu z portfela'
      when zmiana > 0 then 'Doładowanie portfela'
      else 'Korekta / Odpis z portfela'
    end);

  insert into public.transakcje (klient_id, typ_operacji, kwota, opis)
  values (p_klient_id, case when p_rodzaj = 'bonus' then 'portfel_bonus' else 'portfel' end, zmiana, opis);

  return jsonb_build_object(
    'ok', true,
    'portfel', round(razem, 2),
    'bonus', (select portfel_bonus from public.klienci where id = p_klient_id),
    'zmiana', zmiana
  );
end;
$$;

revoke all on function public.portfel_zmien_admin(bigint, numeric, text, text) from public, anon;
grant execute on function public.portfel_zmien_admin(bigint, numeric, text, text) to authenticated;
revoke all on function public.klienci_portfel_synchronizuj() from public, anon, authenticated;
