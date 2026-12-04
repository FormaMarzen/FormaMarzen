-- Cofnięcie migracji 20261204150000_hyrox_rodzaj_treningu
alter table public.hyrox_zawodnicy drop constraint if exists hyrox_zawodnicy_treningi_personalne_check;
alter table public.hyrox_zawodnicy drop constraint if exists hyrox_zawodnicy_rodzaj_treningu_check;
alter table public.hyrox_zawodnicy drop column if exists treningi_personalne;
alter table public.hyrox_zawodnicy drop column if exists rodzaj_treningu;
