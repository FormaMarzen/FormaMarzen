-- RLS punkt D, grupa 2: przepisy i oceny przepisów (Baza wiedzy → Przepisy).
-- baza_przepisow:
--   odczyt – wszyscy;
--   dodanie – zalogowany, jako autor może wpisać tylko siebie (autor_email = e-mail konta);
--   zmiana (edycja, „zgłoś do usunięcia”) – autor przepisu albo administrator;
--   usunięcie – tylko administrator;
--   „Zgłoś błąd” (do_weryfikacji = true) – każdy zalogowany, przez funkcję zglos_blad_przepisu(id),
--   która zmienia wyłącznie to jedno pole.
-- oceny_przepisow:
--   odczyt – wszyscy; dodanie i zmiana – tylko własnej oceny (user_email = e-mail konta) albo administrator;
--   usunięcie – tylko administrator.
-- Cofnięcie: supabase/rollback/20261203160000_rls_d2_przepisy.sql

create or replace function public.zglos_blad_przepisu(p_id integer)
returns void
language sql
security definer
set search_path to ''
as $$
  update public.baza_przepisow set do_weryfikacji = true
  where id = p_id and auth.uid() is not null;
$$;
revoke all on function public.zglos_blad_przepisu(integer) from public, anon;
grant execute on function public.zglos_blad_przepisu(integer) to authenticated;

-- baza_przepisow
alter table public.baza_przepisow enable row level security;
drop policy if exists "baza_przepisow: odczyt dla wszystkich" on public.baza_przepisow;
create policy "baza_przepisow: odczyt dla wszystkich" on public.baza_przepisow
  for select to anon, authenticated using (true);
drop policy if exists "baza_przepisow: dodanie jako autor" on public.baza_przepisow;
create policy "baza_przepisow: dodanie jako autor" on public.baza_przepisow
  for insert to authenticated
  with check (public.is_admin() or lower(trim(autor_email)) = lower(auth.jwt() ->> 'email'));
drop policy if exists "baza_przepisow: zmiana autor lub admin" on public.baza_przepisow;
create policy "baza_przepisow: zmiana autor lub admin" on public.baza_przepisow
  for update to authenticated
  using (public.is_admin() or lower(trim(autor_email)) = lower(auth.jwt() ->> 'email'))
  with check (public.is_admin() or lower(trim(autor_email)) = lower(auth.jwt() ->> 'email'));
drop policy if exists "baza_przepisow: usuniecie tylko admin" on public.baza_przepisow;
create policy "baza_przepisow: usuniecie tylko admin" on public.baza_przepisow
  for delete to authenticated using (public.is_admin());

-- oceny_przepisow
alter table public.oceny_przepisow enable row level security;
drop policy if exists "oceny_przepisow: odczyt dla wszystkich" on public.oceny_przepisow;
create policy "oceny_przepisow: odczyt dla wszystkich" on public.oceny_przepisow
  for select to anon, authenticated using (true);
drop policy if exists "oceny_przepisow: dodanie swojej" on public.oceny_przepisow;
create policy "oceny_przepisow: dodanie swojej" on public.oceny_przepisow
  for insert to authenticated
  with check (public.is_admin() or lower(trim(user_email)) = lower(auth.jwt() ->> 'email'));
drop policy if exists "oceny_przepisow: zmiana swojej" on public.oceny_przepisow;
create policy "oceny_przepisow: zmiana swojej" on public.oceny_przepisow
  for update to authenticated
  using (public.is_admin() or lower(trim(user_email)) = lower(auth.jwt() ->> 'email'))
  with check (public.is_admin() or lower(trim(user_email)) = lower(auth.jwt() ->> 'email'));
drop policy if exists "oceny_przepisow: usuniecie tylko admin" on public.oceny_przepisow;
create policy "oceny_przepisow: usuniecie tylko admin" on public.oceny_przepisow
  for delete to authenticated using (public.is_admin());
