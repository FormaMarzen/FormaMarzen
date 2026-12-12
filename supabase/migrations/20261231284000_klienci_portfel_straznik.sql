-- Strażnik portfela (12.12.2026): stan portfela klubowicza (kolumny "Portfel", portfel, portfel_bonus) zmienia
-- prosto z aplikacji tylko administrator. Klubowicz i trener zmieniają portfel wyłącznie przez funkcje w bazie
-- (zakupy, raty, płatności – te działają jako właściciel bazy) albo przez serwer (płatności online, klucz serwera).
-- Nowy profil założony z aplikacji przez nie-administratora zaczyna z pustym portfelem.
--
-- Wyzwalacz działa z prawami wywołującego (bez security definer): current_user to 'authenticated' / 'anon' tylko
-- przy zapytaniu prosto z aplikacji. Nazwa „klienci_portfel_straznik_trg” – uruchamia się przed
-- „klienci_portfel_synchronizuj_trg” (kolejność alfabetyczna), więc widzi dokładnie to, co wysłała aplikacja.

create or replace function public.klienci_portfel_straznik()
returns trigger
language plpgsql
set search_path to ''
as $$
declare
  stary_tekst numeric;
  nowy_tekst numeric;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if abs(coalesce(public.portfel_liczba(new."Portfel"), 0)) > 0.005
       or abs(coalesce(new.portfel, 0)) > 0.005
       or abs(coalesce(new.portfel_bonus, 0)) > 0.005 then
      raise exception 'Nowy profil zaczyna z pustym portfelem – środki dodaje płatność albo administrator.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  -- porównanie kwot (nie tekstu): ten sam stan zapisany inaczej („10 PLN” / „10.00 PLN”) nie jest zmianą
  stary_tekst := coalesce(public.portfel_liczba(old."Portfel"), old.portfel, 0);
  nowy_tekst := coalesce(public.portfel_liczba(new."Portfel"), 0);
  if (new."Portfel" is distinct from old."Portfel" and abs(nowy_tekst - stary_tekst) > 0.005)
     or (new.portfel is distinct from old.portfel and abs(coalesce(new.portfel, 0) - coalesce(old.portfel, stary_tekst)) > 0.005)
     or (new.portfel_bonus is distinct from old.portfel_bonus and abs(coalesce(new.portfel_bonus, 0) - coalesce(old.portfel_bonus, 0)) > 0.005) then
    raise exception 'Stan portfela może zmienić tylko administrator albo płatność w aplikacji.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.klienci_portfel_straznik() from public, anon;
grant execute on function public.klienci_portfel_straznik() to authenticated;

drop trigger if exists klienci_portfel_straznik_trg on public.klienci;
create trigger klienci_portfel_straznik_trg
  before insert or update on public.klienci
  for each row execute function public.klienci_portfel_straznik();
