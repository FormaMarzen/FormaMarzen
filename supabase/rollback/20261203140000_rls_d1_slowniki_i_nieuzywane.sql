-- COFNIĘCIE RLS punkt D, grupa 1 – przywraca stan sprzed zmiany (RLS wyłączony, brak zasad).

drop policy if exists "aktualne_promocje: odczyt dla wszystkich" on public.aktualne_promocje;
drop policy if exists "aktualne_promocje: zapis tylko admin" on public.aktualne_promocje;
alter table public.aktualne_promocje disable row level security;

drop policy if exists "cwiczenia_slownik: odczyt dla wszystkich" on public.cwiczenia_slownik;
drop policy if exists "cwiczenia_slownik: zapis tylko admin" on public.cwiczenia_slownik;
alter table public.cwiczenia_slownik disable row level security;

alter table public.clothing_campaigns disable row level security;
alter table public.clothing_orders disable row level security;
alter table public.clothing_user_views disable row level security;
alter table public.produkty_spozywcze disable row level security;
