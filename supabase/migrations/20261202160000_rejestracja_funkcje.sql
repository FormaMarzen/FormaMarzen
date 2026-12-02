-- REJESTRACJA PRZEZ BEZPIECZNE FUNKCJE W BAZIE (przygotowanie do zabezpieczenia tabeli klienci)
-- Strony rejestracji czytały dotąd tabelę "klienci" jako osoba niezalogowana (sprawdzenie e-maila,
-- kod polecający) i zmieniały profil ambasadora (rabat za polecenie). Po zabezpieczeniu tabeli "klienci"
-- nie byłoby to możliwe, dlatego te 3 czynności wykonują teraz funkcje w bazie, które zwracają
-- tylko to, co niezbędne:
--   czy_konto_istnieje(e-mail)      -> tak / nie
--   znajdz_ambasadora(kod)          -> id, imię, nazwisko, kod (nic więcej z profilu)
--   nagrodz_ambasadora(id_ambasadora) -> nalicza rabat ambasadorowi; działa tylko dla nowego klubowicza,
--                                      który naprawdę został polecony przez tego ambasadora (wpis w referrals)
-- Logika rabatu (10% / 25% / 35% / 50% przy 1 / 3 / 6 / 10 kwalifikowanych poleceniach) i treść
-- wiadomości na czacie są takie same jak dotąd na stronie /rejestracja-karnet.
-- Cofnięcie: supabase/rollback/20261202160000_rejestracja_funkcje.sql (strony z poprzedniej wersji działają bez tych funkcji)

create or replace function public.czy_konto_istnieje(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.klienci
    where lower(trim("E-mail")) = lower(trim(coalesce(p_email, '')))
      and coalesce(trim(p_email), '') <> ''
  );
$$;

create or replace function public.znajdz_ambasadora(p_kod text)
returns table (id bigint, imie text, nazwisko text, referral_code text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  kod text := trim(coalesce(p_kod, ''));
begin
  if kod = '' then
    return;
  end if;
  return query
    select k.id, k."Imię", k."Nazwisko", k.referral_code
    from public.klienci k
    where lower(k.referral_code) = lower(kod)
    order by k.id
    limit 1;
  if not found and kod ~ '^[0-9]{1,18}$' then
    return query
      select k.id, k."Imię", k."Nazwisko", k.referral_code
      from public.klienci k
      where k.id = kod::bigint
      limit 1;
  end if;
end;
$$;

create or replace function public.nagrodz_ambasadora(p_referrer_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  email_wolajacego text := lower(coalesce(auth.jwt() ->> 'email', ''));
  ja record;
  polecenie record;
  ustawienia record;
  liczba int;
  nowy_rabat int;
  poziom text;
  cena_txt text;
begin
  if email_wolajacego = '' or p_referrer_id is null then
    return null;
  end if;

  select k.id, k."Imię" as imie, k."Nazwisko" as nazwisko into ja
  from public.klienci k
  where lower(trim(k."E-mail")) = email_wolajacego
  order by k.id
  limit 1;
  if not found then
    return null;
  end if;

  select r.* into polecenie
  from public.referrals r
  where r.referrer_id = p_referrer_id and r.referred_client_id = ja.id and r.is_qualified = true
  order by r.id desc
  limit 1;
  if not found then
    return null;
  end if;

  select s.is_active into ustawienia from public.ambassador_settings s where s.id = 1;
  if found and ustawienia.is_active = false then
    return null;
  end if;

  select count(*) into liczba from public.referrals r where r.referrer_id = p_referrer_id and r.is_qualified = true;

  select t.name into poziom
  from public.ambassador_tiers t
  where t.is_active = true and t.required_referrals <= liczba
  order by t.required_referrals desc
  limit 1;

  nowy_rabat := case
    when liczba >= 10 then 50
    when liczba >= 6 then 35
    when liczba >= 3 then 25
    else 10
  end;

  update public.klienci set rabat = nowy_rabat, discount = nowy_rabat || '%' where id = p_referrer_id;

  cena_txt := to_char(coalesce(polecenie.pass_price, 0), 'FM9999990.00') || ' PLN';
  insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, odbiorca_id, tresc, przeczytana)
  values (
    5000, 'Program Ambasador', p_referrer_id,
    '🎉 Świetna wiadomość! Twój znajomy ' || trim(coalesce(ja.imie, '') || ' ' || coalesce(ja.nazwisko, '')) ||
    ' dołączył do klubu z Twojego polecenia i kupił karnet (' || coalesce(polecenie.pass_name, 'karnet') || ' za ' || cena_txt ||
    '). Polecenie zostało zaliczone! Łącznie poleconych: ' || liczba || '.' ||
    case when poziom is not null then ' Twój aktualny status: ' || poziom || '.' else '' end ||
    ' Twój rabat na kolejny karnet wynosi teraz ' || nowy_rabat || '%.',
    false
  );

  return jsonb_build_object('liczba_polecen', liczba, 'rabat', nowy_rabat, 'poziom', poziom);
end;
$$;

revoke all on function public.czy_konto_istnieje(text) from public;
revoke all on function public.znajdz_ambasadora(text) from public;
revoke all on function public.nagrodz_ambasadora(bigint) from public, anon;
grant execute on function public.czy_konto_istnieje(text) to anon, authenticated;
grant execute on function public.znajdz_ambasadora(text) to anon, authenticated;
grant execute on function public.nagrodz_ambasadora(bigint) to authenticated;
