-- COFNIĘCIE RLS punkt D, grupa 3 – przywraca stan sprzed zmiany (RLS wyłączony, brak zasad).

drop policy if exists "push_subscriptions: tylko admin" on public.push_subscriptions;
alter table public.push_subscriptions disable row level security;

drop policy if exists "historia_powiadomien: tylko admin" on public.historia_powiadomien;
alter table public.historia_powiadomien disable row level security;

drop policy if exists "powiadomienia: dodanie przez zalogowanych" on public.powiadomienia;
drop policy if exists "powiadomienia: admin" on public.powiadomienia;
alter table public.powiadomienia disable row level security;
